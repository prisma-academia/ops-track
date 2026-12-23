import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import type Redis from "ioredis";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { getRedis, redisPrefix } from "@/lib/redis/client";
import { logger } from "@/lib/logger";

/**
 * NOT-006 (`11` §6): live inbox badges. Whatever adds or reads inbox items
 * calls `publishInboxChanged(tenantId, userIds)`. Each web instance keeps one
 * in-process bus; Redis pub/sub (OPS-010) carries the change to the other
 * instances. The SSE endpoint (`/api/tenant/notifications/stream`) listens
 * on the bus and sends the user's unread count again when it changes.
 *
 * The message only says "these users' inboxes changed": the count is read
 * from the database in the listener's own tenant context, so nothing private
 * travels through Redis. Without Redis it still works on one instance, and
 * the stream re-reads the count every minute so several instances stay
 * roughly right.
 *
 * NOT-006 follow-up: the same stream carries `update` events, a hint that a
 * record changed (`{ kind, id, status }`; station-day transitions today) so
 * open screens can refresh. Hints go to every stream of the tenant and carry
 * no facts beyond the id and new status; the screen re-reads through its own
 * permission-checked APIs.
 */

export type LiveUpdate = { kind: "station_day" | "trip"; id: string; status?: string | null };
type InboxChange = { tenantId: string; userIds: string[]; update?: LiveUpdate };
const INSTANCE = randomUUID();
const bus = new EventEmitter();
bus.setMaxListeners(0);

const channelName = () => `${redisPrefix()}inbox-changed`;
let subscriber: Redis | null | undefined;

/** Subscribe this instance to other instances' changes (once, lazily). */
function ensureSubscriber() {
  if (subscriber !== undefined) return;
  const base = getRedis();
  if (!base) {
    subscriber = null;
    return;
  }
  // A subscribing connection can't run other commands; it needs its own, with an offline queue so SUBSCRIBE waits for the connection.
  subscriber = base.duplicate({ enableOfflineQueue: true, maxRetriesPerRequest: null });
  subscriber.on("error", () => {});
  subscriber.on("message", (_channel: string, raw: string) => {
    try {
      const msg = JSON.parse(raw) as InboxChange & { origin?: string };
      if (msg.origin === INSTANCE || typeof msg.tenantId !== "string" || !Array.isArray(msg.userIds)) return;
      const u = msg.update;
      const update: LiveUpdate | undefined =
        u && (u.kind === "station_day" || u.kind === "trip") && typeof u.id === "string" ? { kind: u.kind, id: u.id, status: typeof u.status === "string" ? u.status : null } : undefined;
      bus.emit("change", { tenantId: msg.tenantId, userIds: msg.userIds, ...(update ? { update } : {}) } satisfies InboxChange);
    } catch {
      // Not ours or malformed: ignore.
    }
  });
  subscriber.subscribe(channelName()).catch((err: unknown) => logger.warn({ err }, "inbox_live_subscribe_failed"));
}

/** Tell every connected badge of these users that their inbox changed. Never throws. */
export async function publishInboxChanged(tenantId: string, userIds: readonly string[]): Promise<void> {
  const ids = [...new Set(userIds)].filter(Boolean);
  if (!ids.length) return;
  bus.emit("change", { tenantId, userIds: ids } satisfies InboxChange);
  const redis = getRedis();
  if (!redis) return;
  try {
    // Large audiences: one message per 500 people keeps each payload small.
    for (let i = 0; i < ids.length; i += 500) {
      await redis.publish(channelName(), JSON.stringify({ tenantId, userIds: ids.slice(i, i + 500), origin: INSTANCE }));
    }
  } catch (err) {
    logger.warn({ err }, "inbox_live_publish_failed");
  }
}

/** NOT-006 follow-up: tell every open stream of the tenant that a record changed. Never throws. */
export async function publishLiveUpdate(tenantId: string, update: LiveUpdate): Promise<void> {
  const change: InboxChange = { tenantId, userIds: [], update: { kind: update.kind, id: update.id, status: update.status ?? null } };
  bus.emit("change", change);
  const redis = getRedis();
  if (!redis) return;
  try {
    await redis.publish(channelName(), JSON.stringify({ ...change, origin: INSTANCE }));
  } catch (err) {
    logger.warn({ err }, "live_update_publish_failed");
  }
}

/** Unread in-app items of one user (tenant context bound here, so listeners can call it from anywhere). */
export function unreadInboxCount(tenantId: string, userId: string): Promise<number> {
  return runWithContext({ mode: "tenant-admin", tenantId }, () =>
    prisma.notificationDelivery.count({ where: { tenantId, userId, channel: "IN_APP", readAt: null } }),
  ) as Promise<number>;
}

const HEARTBEAT_MS = 25_000;
const POLL_MS = 60_000;
/** Streams end after this; the browser reconnects (EventSource does it by itself). */
const MAX_STREAM_MS = 10 * 60_000;

/** The SSE response for one signed-in user: `count` events with `{ unread }`, and `update` hints (LiveUpdate). */
export function inboxEventStream(who: { tenantId: string; userId: string }, signal: AbortSignal): Response {
  ensureSubscriber();
  const encoder = new TextEncoder();
  let cleanup = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let last = -1;
      let pending: ReturnType<typeof setTimeout> | null = null;
      const write = (text: string) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(text));
        } catch {
          cleanup();
        }
      };
      const sendCount = async (force = false) => {
        try {
          const unread = await unreadInboxCount(who.tenantId, who.userId);
          if (force || unread !== last) {
            last = unread;
            write(`event: count\ndata: ${JSON.stringify({ unread })}\n\n`);
          }
        } catch (err) {
          logger.warn({ err }, "inbox_live_count_failed");
        }
      };
      const onChange = (c: InboxChange) => {
        if (c.tenantId !== who.tenantId) return;
        if (c.update) {
          write(`event: update\ndata: ${JSON.stringify(c.update)}\n\n`);
          return;
        }
        if (!c.userIds.includes(who.userId) || pending) return;
        // Several changes close together (a send and a read) need one count.
        pending = setTimeout(() => {
          pending = null;
          void sendCount();
        }, 250);
      };
      bus.on("change", onChange);
      const heartbeat = setInterval(() => write(`: ping\n\n`), HEARTBEAT_MS);
      const poll = getRedis() ? null : setInterval(() => void sendCount(), POLL_MS);
      const end = setTimeout(() => cleanup(), MAX_STREAM_MS);
      cleanup = () => {
        if (closed) return;
        closed = true;
        bus.off("change", onChange);
        clearInterval(heartbeat);
        if (poll) clearInterval(poll);
        clearTimeout(end);
        if (pending) clearTimeout(pending);
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      signal.addEventListener("abort", () => cleanup(), { once: true });
      write(`retry: 5000\n\n`);
      void sendCount(true);
    },
    cancel() {
      cleanup();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Proxies (nginx/Traefik) must not buffer the stream.
      "X-Accel-Buffering": "no",
    },
  });
}
