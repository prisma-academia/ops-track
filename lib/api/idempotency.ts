import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { ALL_SESSION_COOKIE_NAMES } from "@/lib/auth/session-token";
import { logger } from "@/lib/logger";

/**
 * ARCH-007: `Idempotency-Key` support for mutation routes.
 *
 *   export const POST = idempotent(async (request) => { ... });
 *
 * - No key, or no session credential → the handler runs as before.
 * - First request with a key: recorded IN_PROGRESS, handler runs, its final
 *   response is stored for 24 h.
 * - Same key + same body again: the stored response is replayed
 *   (`Idempotent-Replayed: true`); while the first is still running → 409
 *   `idempotency_in_progress`; same key + different body → 422.
 * - Transient outcomes (5xx, 429, 401/403, thrown errors) are NOT stored, so
 *   the client can retry with the same key.
 */
const TTL_MS = 24 * 3600_000;
const MAX_STORED_BYTES = 512 * 1024;
const KEY_RE = /^[A-Za-z0-9_.:-]{8,128}$/;
const SESSION_COOKIES = ALL_SESSION_COOKIE_NAMES;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

function json(status: number, code: string, message: string, headers: Record<string, string> = {}) {
  return Response.json({ data: null, error: { code, message } }, { status, headers });
}

/** The caller's credential (bearer or session cookie), never stored — only hashed. */
function credentialOf(request: Request): string | null {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth;
  const cookie = request.headers.get("cookie") ?? "";
  const found = cookie
    .split(/;\s*/)
    .filter((c) => SESSION_COOKIES.includes(c.split("=")[0]))
    .sort();
  return found.length ? found.join(";") : null;
}

function isFinal(status: number): boolean {
  return status < 500 && status !== 429 && status !== 401 && status !== 403 && status !== 408;
}

export function idempotent<R extends Request, A extends unknown[]>(handler: (request: R, ...rest: A) => Promise<Response>) {
  return async (request: R, ...rest: A): Promise<Response> => {
    const key = request.headers.get("idempotency-key");
    if (!key) return handler(request, ...rest);
    if (!KEY_RE.test(key)) return json(400, "bad_idempotency_key", "Idempotency-Key must be 8-128 letters, digits or - _ . :");
    const credential = credentialOf(request);
    if (!credential) return handler(request, ...rest);

    const scope = sha256(credential);
    const path = new URL(request.url).pathname;
    const body = await request.clone().text();
    const requestHash = sha256(`${request.method} ${path}\n${body}`);
    const now = new Date();

    await prisma.idempotencyRecord.deleteMany({ where: { scope, key, expiresAt: { lt: now } } });
    const claimed = await prisma.idempotencyRecord.createMany({
      data: [{ scope, key, method: request.method, path, requestHash, status: "IN_PROGRESS", expiresAt: new Date(now.getTime() + TTL_MS) }],
      skipDuplicates: true,
    });

    if (claimed.count === 0) {
      const rec = await prisma.idempotencyRecord.findUnique({ where: { scope_key: { scope, key } } });
      if (!rec) return json(409, "idempotency_in_progress", "This request is still being processed. Try again in a moment.", { "Retry-After": "1" });
      if (rec.requestHash !== requestHash) return json(422, "idempotency_key_reused", "This request key was already used for a different request.");
      if (rec.status !== "DONE" || rec.responseStatus === null) {
        return json(409, "idempotency_in_progress", "This request is still being processed. Try again in a moment.", { "Retry-After": "1" });
      }
      return new Response(rec.responseBody ?? "", {
        status: rec.responseStatus,
        headers: { "content-type": rec.contentType ?? "application/json", "idempotent-replayed": "true" },
      });
    }

    const release = () => prisma.idempotencyRecord.deleteMany({ where: { scope, key, status: "IN_PROGRESS" } }).catch(() => undefined);
    let res: Response;
    try {
      res = await handler(request, ...rest);
    } catch (err) {
      await release();
      throw err;
    }
    if (!isFinal(res.status)) {
      await release();
      return res;
    }
    try {
      const text = await res.clone().text();
      if (text.length > MAX_STORED_BYTES) {
        logger.warn({ path, bytes: text.length }, "idempotency_response_too_large");
        await release();
        return res;
      }
      await prisma.idempotencyRecord.update({
        where: { scope_key: { scope, key } },
        data: { status: "DONE", responseStatus: res.status, responseBody: text, contentType: res.headers.get("content-type") },
      });
    } catch (err) {
      logger.error({ err, path }, "idempotency_store_failed");
    }
    return res;
  };
}
