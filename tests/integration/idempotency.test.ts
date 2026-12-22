import { describe, expect, it } from "vitest";
import { idempotent } from "@/lib/api/idempotency";
import { asPlatform, prisma, uniq } from "./helpers";

function req(body: unknown, opts: { key?: string; cookie?: string | null } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.key) headers["idempotency-key"] = opts.key;
  if (opts.cookie !== null) headers.cookie = opts.cookie ?? `__mt-tenant-session=${uniq("s")}; mt-csrf=x`;
  return new Request("https://acme.opstrack.ng/api/tenant/clients/dispense", { method: "POST", headers, body: JSON.stringify(body) });
}

function counter(status = 200, delayMs = 0) {
  let n = 0;
  const handler = idempotent(async (request: Request) => {
    n++;
    const body = (await request.json()) as { litres: number };
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
    return Response.json({ data: { run: n, litres: body.litres }, error: null }, { status });
  });
  return { handler, runs: () => n };
}

describe("ARCH-007 Idempotency-Key", () => {
  it("runs once and replays the first response for a retry with the same key and body", async () => {
    const { handler, runs } = counter();
    const cookie = `__mt-tenant-session=${uniq("s")}`;
    const key = uniq("key-");
    const a = await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    const b = await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    expect(runs()).toBe(1);
    expect(await a.json()).toEqual(await b.json());
    expect(b.headers.get("idempotent-replayed")).toBe("true");
    expect(b.status).toBe(200);
  });

  it("refuses a reused key with a different body, and keeps callers apart", async () => {
    const { handler, runs } = counter();
    const cookie = `__mt-tenant-session=${uniq("s")}`;
    const key = uniq("key-");
    await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    const reused = await asPlatform(() => handler(req({ litres: 50 }, { key, cookie })));
    expect(reused.status).toBe(422);
    expect(await reused.json()).toMatchObject({ error: { code: "idempotency_key_reused" } });
    // Same key from another session is a different request.
    const other = await asPlatform(() => handler(req({ litres: 40 }, { key })));
    expect(other.status).toBe(200);
    expect(runs()).toBe(2);
  });

  it("answers 409 while the first request is still running", async () => {
    const { handler, runs } = counter(200, 150);
    const cookie = `__mt-tenant-session=${uniq("s")}`;
    const key = uniq("key-");
    const [a, b] = await Promise.all([
      asPlatform(() => handler(req({ litres: 40 }, { key, cookie }))),
      new Promise((r) => setTimeout(r, 30)).then(() => asPlatform(() => handler(req({ litres: 40 }, { key, cookie })))),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(409);
    expect(await b.json()).toMatchObject({ error: { code: "idempotency_in_progress" } });
    expect(runs()).toBe(1);
  });

  it("does not store server errors, so the retry runs again", async () => {
    const { handler, runs } = counter(503);
    const cookie = `__mt-tenant-session=${uniq("s")}`;
    const key = uniq("key-");
    await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    expect(runs()).toBe(2);
    expect(await asPlatform(() => prisma.idempotencyRecord.count({ where: { key } }))).toBe(0);
  });

  it("is a no-op without a key or without a session, and rejects malformed keys", async () => {
    const { handler, runs } = counter();
    await asPlatform(() => handler(req({ litres: 1 })));
    await asPlatform(() => handler(req({ litres: 1 })));
    await asPlatform(() => handler(req({ litres: 1 }, { key: uniq("key-"), cookie: null })));
    expect(runs()).toBe(3);
    const bad = await asPlatform(() => handler(req({ litres: 1 }, { key: "short" })));
    expect(bad.status).toBe(400);
  });

  it("expired records are purged and the key can be used again", async () => {
    const { handler, runs } = counter();
    const cookie = `__mt-tenant-session=${uniq("s")}`;
    const key = uniq("key-");
    await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    await asPlatform(() => prisma.idempotencyRecord.updateMany({ where: { key }, data: { expiresAt: new Date(Date.now() - 1000) } }));
    await asPlatform(() => handler(req({ litres: 40 }, { key, cookie })));
    expect(runs()).toBe(2);
  });
});
