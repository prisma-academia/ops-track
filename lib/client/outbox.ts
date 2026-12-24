import { apiPost, newIdempotencyKey, type ApiResponse } from "@/lib/client/api";

/**
 * UX-012 (`todov1/11` §6): the web outbox for field screens. A write that
 * could not reach the server (no network, timeout, gateway down) is kept in
 * IndexedDB on this device with the Idempotency-Key it was first sent with,
 * and replayed in order when the connection comes back. The server answers a
 * replay of a write it already applied with the stored result (ARCH-007), so
 * a sale is never recorded twice.
 *
 * Keys are kept by the server for 24 hours; an item older than that is not
 * replayed automatically (it could double-post) and waits for a person to
 * check it and send or discard it.
 */
export type OutboxItem = {
  id: string;
  url: string;
  body: unknown;
  idempotencyKey: string;
  /** What the person sees ("12 L PMS for ABC-123XY"). */
  label: string;
  createdAt: number;
  attempts: number;
  state: "queued" | "sending" | "failed" | "held";
  lastError: string | null;
};

export const OUTBOX_EVENT = "opstrack:outbox";
/** Server-side idempotency window (lib/api/idempotency.ts) less a margin. */
export const OUTBOX_AUTO_REPLAY_MS = 23 * 3600_000;

const DB = "opstrack-outbox";
const STORE = "items";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: "id" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await openDb();
  return new Promise<T | undefined>((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => {
      db.close();
      resolve(req ? req.result : undefined);
    };
    t.onerror = () => {
      db.close();
      reject(t.error);
    };
  });
}

const announce = () => {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OUTBOX_EVENT));
};

export function outboxSupported(): boolean {
  return typeof indexedDB !== "undefined";
}

export async function listOutbox(): Promise<OutboxItem[]> {
  if (!outboxSupported()) return [];
  const all = (await tx<OutboxItem[]>("readonly", (s) => s.getAll() as IDBRequest<OutboxItem[]>)) ?? [];
  return all.sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * Q3 (UX-012, owner decision 2026-12-24): a fill that needs the driver's PIN or
 * one-time code is never queued offline. The code would be stored on this
 * device until sent, and a rotating code expires long before it is replayed.
 */
export function carriesDriverProof(body: unknown): boolean {
  if (!body || typeof body !== "object") return false;
  const b = body as Record<string, unknown>;
  return (typeof b.driverPin === "string" && b.driverPin !== "") || (typeof b.driverCode === "string" && b.driverCode !== "");
}

export class OutboxRefusedError extends Error {}

export async function enqueueOutbox(input: { url: string; body: unknown; idempotencyKey: string; label: string }): Promise<OutboxItem> {
  if (carriesDriverProof(input.body)) {
    throw new OutboxRefusedError("A fill that needs the driver's PIN or code can't be queued offline. Wait for signal and send it again.");
  }
  const item: OutboxItem = { id: input.idempotencyKey, ...input, createdAt: Date.now(), attempts: 0, state: "queued", lastError: null };
  await tx("readwrite", (s) => s.put(item));
  announce();
  return item;
}

export async function removeOutbox(id: string): Promise<void> {
  await tx("readwrite", (s) => s.delete(id));
  announce();
}

async function put(item: OutboxItem) {
  await tx("readwrite", (s) => s.put(item));
}

/**
 * UX-012 (station receipt and expense forms): send a write, and when the
 * network is down queue it on this device with the key it was sent with, so
 * the replay is applied once. Never queues a body carrying a driver PIN or code
 * (Q3), and only routes that honour the Idempotency-Key may use it. The caller
 * keeps `key` across a person's retries of the same submission.
 */
export async function postOrQueue<T>(input: { url: string; body: unknown; label: string; key?: string }): Promise<{ queued: false; res: ApiResponse<T> } | { queued: true; item: OutboxItem }> {
  const key = input.key ?? newIdempotencyKey();
  const res = await apiPost<T>(input.url, input.body, { idempotencyKey: key, retries: 1, timeoutMs: 20_000 });
  if (res.error && isOfflineError(res.error) && outboxSupported() && !carriesDriverProof(input.body)) {
    const item = await enqueueOutbox({ url: input.url, body: input.body, idempotencyKey: key, label: input.label });
    return { queued: true, item };
  }
  return { queued: false, res };
}

/** A network-level failure: the write may or may not have reached the server, so it is safe to keep and replay. */
export function isOfflineError(err: { code: string; status?: number } | null | undefined): boolean {
  if (!err) return false;
  return err.code === "network_error" || err.code === "timeout" || (err.status !== undefined && [502, 503, 504].includes(err.status));
}

let flushing: Promise<{ sent: number; failed: number }> | null = null;

/**
 * Send queued items in order. Stops at the first network failure (still
 * offline); a refusal by the server (4xx) marks that item failed for a person
 * to read, and the rest continue.
 */
export function flushOutbox(opts: { includeHeld?: boolean } = {}): Promise<{ sent: number; failed: number }> {
  if (flushing) return flushing;
  flushing = (async () => {
    let sent = 0;
    let failed = 0;
    try {
      for (const item of await listOutbox()) {
        if (item.state === "failed") continue;
        const tooOld = Date.now() - item.createdAt > OUTBOX_AUTO_REPLAY_MS;
        if ((item.state === "held" || tooOld) && !opts.includeHeld) {
          if (item.state !== "held") await put({ ...item, state: "held", lastError: "Older than a day: check it was not already recorded, then send or discard it." });
          continue;
        }
        await put({ ...item, state: "sending", attempts: item.attempts + 1 });
        announce();
        const res = await apiPost(item.url, item.body, { idempotencyKey: item.idempotencyKey, retries: 1, timeoutMs: 20_000 });
        if (!res.error) {
          await removeOutbox(item.id);
          sent++;
          continue;
        }
        if (isOfflineError(res.error)) {
          await put({ ...item, state: "queued", attempts: item.attempts + 1, lastError: res.error.message });
          break;
        }
        await put({ ...item, state: "failed", attempts: item.attempts + 1, lastError: res.error.message });
        failed++;
      }
    } finally {
      flushing = null;
      announce();
    }
    return { sent, failed };
  })();
  return flushing;
}
