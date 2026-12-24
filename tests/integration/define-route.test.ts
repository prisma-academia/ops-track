import { describe, expect, it, vi, beforeEach } from "vitest";
import { z } from "zod";

type Actor = { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: ("STATION" | "FLEET")[]; organizationId: null };
let actor: Actor | null = null;
const { csrf, limit } = vi.hoisted(() => ({ csrf: vi.fn(async () => undefined), limit: vi.fn(async (...args: unknown[]) => void args) }));
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: csrf }));
vi.mock("@/lib/auth/rate-limit", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/rate-limit")>()), enforceRateLimit: limit }));
vi.mock("@/lib/auth/guards", async (orig) => {
  const m = await orig<typeof import("@/lib/auth/guards")>();
  return { ...m, requireTenantActor: vi.fn(async () => { if (!actor) throw new m.AuthError(401, "Sign in."); return actor; }) };
});

import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { uniq } from "./helpers";

const url = "https://acme.opstrack.test/api/tenant/thing";
const post = (body: string | object, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers: { "content-type": "application/json", cookie: `__mt-tenant-session=${uniq("s")}`, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const as = (isOwner = false, perms: string[] = []) => { actor = { kind: "tenant", tenantId: "t-1", userId: "u-1", isOwner, permissions: new Set(perms), activeModules: ["STATION"], organizationId: null }; };
const read = async (r: Response) => ({ status: r.status, json: (await r.json()) as { data: unknown; error: { code: string; message: string } | null } });

beforeEach(() => { csrf.mockClear(); limit.mockClear(); actor = null; });

describe("ARCH-001 defineRoute", () => {
  const route = defineRoute({
    auth: { kind: "tenant" },
    body: z.object({ n: z.number().int() }),
    status: 201,
    handler: async ({ body, params }) => ({ doubled: body.n * 2, id: params.id ?? null }),
  });

  it("checks CSRF on mutations only, then auth, then validates, and wraps the result", async () => {
    expect((await read(await route(post({ n: 2 })))).json.error?.code).toBe("unauthorized");
    expect(csrf).toHaveBeenCalledTimes(1);
    as();
    const done = await read(await route(post({ n: 2 }), { params: Promise.resolve({ id: "x" }) }));
    expect(done).toEqual({ status: 201, json: { data: { doubled: 4, id: "x" }, error: null } });
    const reader = defineRoute({ auth: { kind: "tenant" }, query: z.object({ q: z.string() }), handler: async ({ query }) => query.q });
    expect((await read(await reader(new Request(`${url}?q=hi`)))).json.data).toBe("hi");
    expect(csrf).toHaveBeenCalledTimes(2);
    expect((await read(await reader(new Request(url)))).json.error?.code).toBe("validation_error");
  });

  it("answers bad JSON and bad input with 400, domain errors with their code", async () => {
    as();
    expect(await read(await route(post("{nope")))).toMatchObject({ status: 400, json: { error: { code: "validation_error" } } });
    expect((await read(await route(post({ n: 1.5 })))).json.error?.message).toMatch(/^n:/);
    const failing = defineRoute({ auth: { kind: "tenant" }, handler: async () => { throw new DomainError(409, "conflict", "Taken."); } });
    expect(await read(await failing(post({})))).toMatchObject({ status: 409, json: { error: { code: "conflict" } } });
  });

  it("ARCH-002: puts the request id in the error body", async () => {
    as();
    const failing = defineRoute({ auth: { kind: "tenant" }, handler: async () => { throw new DomainError(409, "conflict", "Taken."); } });
    const res = (await (await failing(post({}, { "x-request-id": "req-123" }))).json()) as { error: { requestId?: string } };
    expect(res.error.requestId).toBe("req-123");
  });

  it("enforces owner-only and any-of permissions", async () => {
    const ownerOnly = defineRoute({ auth: { kind: "tenant", ownerOnly: true }, handler: async () => "ok" });
    const anyOf = defineRoute({ auth: { kind: "tenant", anyOf: ["tenant.clients:write", "tenant.shifts:write"] }, handler: async () => "ok" });
    as(false, ["tenant.shifts:write"]);
    expect((await ownerOnly(new Request(url))).status).toBe(403);
    expect((await anyOf(new Request(url))).status).toBe(200);
    as(false, ["tenant.prices:read"]);
    expect((await anyOf(new Request(url))).status).toBe(403);
    as(true);
    expect((await ownerOnly(new Request(url))).status).toBe(200);
    expect((await anyOf(new Request(url))).status).toBe(200);
  });

  it("passes a Response through, rate-limits per actor, and replays an Idempotency-Key", async () => {
    as();
    const raw = defineRoute({ auth: { kind: "tenant" }, rateLimit: RATE_PRESETS.LOGIN, handler: async () => new Response("csv", { headers: { "content-type": "text/csv" } }) });
    const r = await raw(new Request(url));
    expect([r.status, await r.text(), r.headers.get("content-type")]).toEqual([200, "csv", "text/csv"]);
    expect(limit).toHaveBeenCalledWith(RATE_PRESETS.LOGIN, ["tenant:u-1"]);

    let runs = 0;
    const counted = defineRoute({ auth: { kind: "tenant" }, body: z.object({ n: z.number() }), handler: async () => ({ run: ++runs }) });
    const key = uniq("key-");
    const cookie = `__mt-tenant-session=${uniq("s")}`;
    const first = await read(await counted(post({ n: 1 }, { "idempotency-key": key, cookie })));
    const again = await counted(post({ n: 1 }, { "idempotency-key": key, cookie }));
    expect(first.json.data).toEqual({ run: 1 });
    expect(again.headers.get("idempotent-replayed")).toBe("true");
    expect(((await again.json()) as { data: unknown }).data).toEqual({ run: 1 });
    expect(runs).toBe(1);
  });
});
