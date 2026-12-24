import crypto from "node:crypto";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { seal } from "@/lib/crypto/secret-box";
import { DomainError } from "@/lib/api/domain-error";
import { Prisma, type WebhookDeliveryStatus } from "@/lib/generated/prisma/client";
import { rotateRing } from "./secret-ring";
import { TEST_EVENT, eventsForScope, normaliseSubscription, type WebhookScope } from "./catalogue";
import { checkEndpointUrl } from "./url-guard";
import { generateSecret, secretHint } from "./signing";
import { webhookBody } from "./fanout";
import { attemptDelivery } from "./deliver";
import type { RateLimitPreset } from "@/lib/auth/rate-limit";

/**
 * ARCH-014: register and manage outbound webhook endpoints, read the delivery
 * log, send a test ping and replay a delivery.
 *
 * `owner.tenantId` is the workspace (tenant routes, tenant context) or null
 * for console endpoints (platform routes, platform context). Every lookup
 * matches the owner explicitly, so a console call never touches a
 * workspace's endpoints and the other way round.
 *
 * The signing secret is shown once, when it is created or rotated; only the
 * sealed copy and its last 4 characters are kept. A rotated-out secret keeps
 * signing alongside the new one for ROTATION_OVERLAP_HOURS.
 */
export type WebhookOwner = { tenantId: string | null };
/** Console (platform) endpoints. */
export const CONSOLE: WebhookOwner = { tenantId: null };
export const MAX_ENDPOINTS = 10;
export const ROTATION_OVERLAP_HOURS = 24;
/** Test pings and replays make an outbound call on demand: 20 per 10 minutes per person. */
export const WEBHOOK_SEND_LIMIT: RateLimitPreset = { name: "webhook-send", limit: 20, windowSeconds: 600 };

const scopeOf = (o: WebhookOwner): WebhookScope => (o.tenantId ? "tenant" : "platform");

export const EndpointInput = z.object({
  url: z.string().trim().min(1).max(2000),
  description: z.string().trim().max(200).optional(),
  events: z.array(z.string().trim().min(1).max(64)).min(1).max(50),
});

export const EndpointUpdateInput = z.object({
  url: z.string().trim().min(1).max(2000).optional(),
  description: z.string().trim().max(200).nullable().optional(),
  events: z.array(z.string().trim().min(1).max(64)).min(1).max(50).optional(),
  /** Pause or resume. Resuming a disabled endpoint clears its failure count. */
  status: z.enum(["ACTIVE", "PAUSED"]).optional(),
});

export const DeliveryQuery = z.object({
  endpointId: z.string().max(64).optional(),
  status: z.enum(["PENDING", "DELIVERED", "FAILED"]).optional(),
  eventType: z.string().max(64).optional(),
  cursor: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

function validUrl(raw: string): string {
  const c = checkEndpointUrl(raw);
  if (!c.ok) throw new DomainError(400, "webhook_url_invalid", c.reason);
  return c.url.toString();
}

function validEvents(owner: WebhookOwner, events: readonly string[]): string[] {
  const list = normaliseSubscription(events, scopeOf(owner));
  if (!list || !list.length) throw new DomainError(400, "webhook_event_unknown", "Pick events from the list.");
  return list;
}

const endpointSelect = {
  id: true,
  url: true,
  description: true,
  events: true,
  status: true,
  secretHint: true,
  previousSecretExpiresAt: true,
  consecutiveFailures: true,
  disabledReason: true,
  lastDeliveryAt: true,
  lastSuccessAt: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.WebhookEndpointSelect;

async function load(owner: WebhookOwner, id: string) {
  const e = await prisma.webhookEndpoint.findFirst({ where: { id, tenantId: owner.tenantId } });
  if (!e) throw new DomainError(404, "webhook_endpoint_not_found", "That webhook endpoint doesn't exist.");
  return e;
}

/** Events this owner may subscribe to (for the form). */
export function availableEvents(owner: WebhookOwner) {
  return eventsForScope(scopeOf(owner)).map((e) => ({ type: e.type, label: e.label }));
}

export async function listEndpoints(owner: WebhookOwner) {
  const endpoints = await prisma.webhookEndpoint.findMany({ where: { tenantId: owner.tenantId }, select: endpointSelect, orderBy: { createdAt: "asc" } });
  const since = new Date(Date.now() - 7 * 86_400_000);
  const counts = endpoints.length
    ? await prisma.webhookDelivery.groupBy({ by: ["endpointId", "status"], where: { tenantId: owner.tenantId, endpointId: { in: endpoints.map((e) => e.id) }, createdAt: { gte: since } }, _count: { _all: true } })
    : [];
  return endpoints.map((e) => {
    const mine = counts.filter((c) => c.endpointId === e.id);
    const n = (s: WebhookDeliveryStatus) => mine.find((c) => c.status === s)?._count._all ?? 0;
    return { ...e, last7Days: { pending: n("PENDING"), delivered: n("DELIVERED"), failed: n("FAILED") } };
  });
}

export async function createEndpoint(owner: WebhookOwner, input: z.infer<typeof EndpointInput>, actorId: string) {
  const url = validUrl(input.url);
  const events = validEvents(owner, input.events);
  const count = await prisma.webhookEndpoint.count({ where: { tenantId: owner.tenantId } });
  if (count >= MAX_ENDPOINTS) throw new DomainError(409, "webhook_endpoint_limit", `You can register up to ${MAX_ENDPOINTS} endpoints. Remove one first.`);
  const secret = generateSecret();
  const endpoint = await prisma.webhookEndpoint.create({
    data: { tenantId: owner.tenantId, url, description: input.description || null, events, secretSealed: seal(secret), secretHint: secretHint(secret), createdById: actorId },
    select: endpointSelect,
  });
  return { endpoint, secret };
}

export async function updateEndpoint(owner: WebhookOwner, id: string, input: z.infer<typeof EndpointUpdateInput>) {
  const before = await load(owner, id);
  const data: Prisma.WebhookEndpointUpdateManyMutationInput = {};
  if (input.url !== undefined) data.url = validUrl(input.url);
  if (input.description !== undefined) data.description = input.description || null;
  if (input.events !== undefined) data.events = validEvents(owner, input.events);
  if (input.status === "PAUSED") data.status = "PAUSED";
  if (input.status === "ACTIVE") Object.assign(data, { status: "ACTIVE", consecutiveFailures: 0, disabledReason: null });
  await prisma.webhookEndpoint.updateMany({ where: { id, tenantId: owner.tenantId }, data });
  const after = await prisma.webhookEndpoint.findFirst({ where: { id, tenantId: owner.tenantId }, select: endpointSelect });
  return { before: { url: before.url, events: before.events, status: before.status, description: before.description }, endpoint: after! };
}

export async function rotateSecret(owner: WebhookOwner, id: string, now = new Date()) {
  const e = await load(owner, id);
  const secret = generateSecret();
  const previousValidUntil = new Date(now.getTime() + ROTATION_OVERLAP_HOURS * 3_600_000);
  // ARCH-014 sweep: a secret rotated out earlier and still in its window stays valid (secret-ring.ts).
  const ring = rotateRing(e, seal(secret), previousValidUntil, now);
  await prisma.webhookEndpoint.updateMany({
    where: { id, tenantId: owner.tenantId },
    data: { ...ring, olderSecrets: ring.olderSecrets.length ? ring.olderSecrets : Prisma.DbNull, secretHint: secretHint(secret) },
  });
  return { secret, secretHint: secretHint(secret), previousValidUntil, olderValid: ring.olderSecrets.length };
}

export async function deleteEndpoint(owner: WebhookOwner, id: string) {
  const e = await load(owner, id);
  await prisma.webhookEndpoint.deleteMany({ where: { id, tenantId: owner.tenantId } });
  return { url: e.url, events: e.events };
}

function assertSendable(e: { status: string }) {
  if (e.status !== "ACTIVE") throw new DomainError(409, "webhook_endpoint_inactive", "Resume the endpoint before sending to it.");
}

/** Send a `webhook.test` ping now and report what the receiver answered. */
export async function sendTestEvent(owner: WebhookOwner, id: string, now = new Date()) {
  const e = await load(owner, id);
  assertSendable(e);
  const eventId = `test_${crypto.randomUUID()}`;
  const body = webhookBody({ id: eventId, type: TEST_EVENT, occurredAt: now, tenantId: owner.tenantId, data: { message: "Test event from OpsTrack. Answer with any 2xx status." } });
  const d = await prisma.webhookDelivery.create({ data: { tenantId: owner.tenantId, endpointId: e.id, eventId, eventType: TEST_EVENT, body, nextAttemptAt: now, lockedUntil: new Date(now.getTime() + 120_000) }, select: { id: true } });
  const outcome = await attemptDelivery(d.id, "test");
  return { deliveryId: d.id, outcome };
}

export async function listDeliveries(owner: WebhookOwner, q: z.infer<typeof DeliveryQuery>) {
  const take = q.limit ?? 50;
  const rows = await prisma.webhookDelivery.findMany({
    where: {
      tenantId: owner.tenantId,
      ...(q.endpointId ? { endpointId: q.endpointId } : {}),
      ...(q.status ? { status: q.status } : {}),
      ...(q.eventType ? { eventType: q.eventType } : {}),
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: take + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
    select: {
      id: true,
      endpointId: true,
      eventId: true,
      eventType: true,
      status: true,
      attempts: true,
      nextAttemptAt: true,
      lastStatusCode: true,
      lastError: true,
      deliveredAt: true,
      replayCount: true,
      createdAt: true,
      endpoint: { select: { url: true } },
    },
  });
  const more = rows.length > take;
  const items = (more ? rows.slice(0, take) : rows).map(({ endpoint, ...r }) => ({ ...r, url: endpoint.url }));
  return { deliveries: items, nextCursor: more ? items[items.length - 1]!.id : null };
}

export async function getDelivery(owner: WebhookOwner, id: string) {
  const d = await prisma.webhookDelivery.findFirst({
    where: { id, tenantId: owner.tenantId },
    include: { endpoint: { select: { id: true, url: true, status: true } }, log: { orderBy: { requestedAt: "desc" }, take: 50 } },
  });
  if (!d) throw new DomainError(404, "webhook_delivery_not_found", "That delivery doesn't exist.");
  const { lockedUntil: _lock, ...rest } = d;
  void _lock;
  return rest;
}

/** Send a delivery again now (same body and event id, fresh signature). Delivered or failed ones only. */
export async function replayDelivery(owner: WebhookOwner, id: string) {
  const d = await prisma.webhookDelivery.findFirst({ where: { id, tenantId: owner.tenantId }, include: { endpoint: { select: { status: true } } } });
  if (!d) throw new DomainError(404, "webhook_delivery_not_found", "That delivery doesn't exist.");
  assertSendable(d.endpoint);
  if (d.status === "PENDING") throw new DomainError(409, "webhook_delivery_pending", "This delivery is still being retried. Wait for it to finish or fail.");
  const now = new Date();
  // Claim it so the drain never sends it at the same time.
  const claimed = await prisma.webhookDelivery.updateMany({
    where: { id, tenantId: owner.tenantId, status: d.status, attempts: d.attempts },
    data: { replayCount: { increment: 1 }, lockedUntil: new Date(now.getTime() + 120_000) },
  });
  if (!claimed.count) throw new DomainError(409, "webhook_delivery_pending", "Someone else is sending this delivery right now.");
  const outcome = await attemptDelivery(id, "replay");
  return { before: { status: d.status, attempts: d.attempts }, outcome };
}
