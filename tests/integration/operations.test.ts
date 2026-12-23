import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const actor = { kind: "platform", userId: "", isSuperAdmin: true, permissions: new Set<string>() };
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/step-up", () => ({ requirePlatformStepUp: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requirePlatformActor: vi.fn(async () => actor),
}));

import { PUT as putFlag, DELETE as deleteFlag } from "@/app/api/platform/operations/flags/[key]/route";
import { POST as retryRoute } from "@/app/api/platform/operations/outbox/[id]/retry/route";
import { POST as discardRoute } from "@/app/api/platform/operations/outbox/[id]/discard/route";
import { POST as replayRoute } from "@/app/api/platform/operations/webhooks/[id]/replay/route";
import { POST as runJobRoute } from "@/app/api/platform/operations/jobs/[name]/run/route";
import { GET as overviewRoute } from "@/app/api/platform/operations/route";
import { requirePlatformStepUp } from "@/lib/auth/step-up";
import { globalMaintenance, invalidateFlags, isFeatureEnabled, setFlag } from "@/lib/ops/flags";
import { jobsOverview, runJobNow } from "@/lib/ops/jobs";
import { assertTenantOpen } from "@/lib/tenant/gate";
import { assertSignupAllowed } from "@/lib/auth/signup-guard";
import { runStructured, tenantAiStatus } from "@/lib/ai/gateway";
import type { Job } from "@/lib/jobs/runner";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const asTenant = <T>(tenantId: string, fn: () => Promise<T>): Promise<T> =>
  Promise.resolve(runWithContext({ mode: "tenant-admin", tenantId }, async () => await fn()));

const json = (body?: unknown) => (body === undefined ? undefined : JSON.stringify(body));
const req = (url: string, method: string, body?: unknown) =>
  new Request(`http://admin.opstrack.test${url}`, { method, body: json(body), headers: { "content-type": "application/json", "user-agent": "vitest" } });
const withId = <P extends Record<string, string>>(params: P) => ({ params: Promise.resolve(params) });
const lastAudit = (action: string, targetId?: string) =>
  asPlatform(() => prisma.activityLog.findFirst({ where: { action, ...(targetId ? { targetId } : {}) }, orderBy: { createdAt: "desc" } }));
const TYPE = "ops.test.event";

async function staff() {
  return asPlatform(() => prisma.platformUser.create({ data: { email: `${uniq("ops")}@example.com`, passwordHash: "x", isSuperAdmin: true } }));
}

beforeEach(async () => {
  actor.userId = (await staff()).id;
  invalidateFlags();
});

afterAll(async () => {
  await asPlatform(async () => {
    await prisma.featureFlag.deleteMany({});
    await prisma.outboxEvent.deleteMany({ where: { type: TYPE } });
    await prisma.jobRun.deleteMany({ where: { job: { startsWith: "ops-test-" } } });
  });
  invalidateFlags();
});

describe("CON-011 feature flags and kill switches", () => {
  it("resolves kill switches: global off wins, a tenant can be switched off alone, and changes are audited", async () => {
    const a = await makeTenant("Ops A");
    const b = await makeTenant("Ops B");
    expect(await isFeatureEnabled(a.id, "ai")).toBe(true); // default on

    // Per-tenant off (by slug), through the route.
    let res: Response = await asPlatform(() => putFlag(req("/api/platform/operations/flags/ai", "PUT", { tenant: a.slug, enabled: false }), withId({ key: "ai" })));
    expect(res.status).toBe(200);
    expect(await isFeatureEnabled(a.id, "ai")).toBe(false);
    expect(await isFeatureEnabled(b.id, "ai")).toBe(true);
    expect(requirePlatformStepUp).not.toHaveBeenCalled(); // per-tenant change: no step-up
    const audit = await lastAudit("ops.flag.set", `ai:${a.id}`);
    expect(audit).toMatchObject({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: a.id, targetType: "FeatureFlag" });
    expect(audit?.afterJson).toMatchObject({ enabled: false });

    // Global off beats a tenant that is explicitly on.
    await asPlatform(() => setFlag({ key: "ai", tenant: b.id, enabled: true, actorId: actor.userId }));
    res = await asPlatform(() => putFlag(req("/api/platform/operations/flags/ai", "PUT", { tenant: null, enabled: false }), withId({ key: "ai" })));
    expect(res.status).toBe(200);
    expect(requirePlatformStepUp).toHaveBeenCalledTimes(1); // platform-wide change needs step-up
    expect(await isFeatureEnabled(b.id, "ai")).toBe(false);
    expect(await isFeatureEnabled(null, "ai")).toBe(false);

    // Reset the global row: b is on again, a stays off.
    res = await asPlatform(() => deleteFlag(req("/api/platform/operations/flags/ai", "DELETE", { tenantId: null }), withId({ key: "ai" })));
    expect(res.status).toBe(200);
    expect(await lastAudit("ops.flag.clear", "ai:global")).toBeTruthy();
    expect(await isFeatureEnabled(b.id, "ai")).toBe(true);
    expect(await isFeatureEnabled(a.id, "ai")).toBe(false);

    // Typed: unknown keys and scopes a flag doesn't allow are refused.
    res = await asPlatform(() => putFlag(req("/api/platform/operations/flags/nope", "PUT", { enabled: false }), withId({ key: "nope" })));
    expect(res.status).toBe(404);
    res = await asPlatform(() => putFlag(req("/api/platform/operations/flags/signups", "PUT", { tenant: a.id, enabled: false }), withId({ key: "signups" })));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("flag_scope_not_allowed");
    await asPlatform(() => prisma.featureFlag.deleteMany({ where: { key: "ai" } }));
    invalidateFlags();
  });

  it("kill switches take effect: sign-ups refused, AI never called", async () => {
    await assertSignupAllowed({ email: "owner@example.com", ip: "203.0.113.10" });
    await asPlatform(() => setFlag({ key: "signups", tenant: null, enabled: false, actorId: actor.userId }));
    await expect(assertSignupAllowed({ email: "owner@example.com", ip: "203.0.113.10" })).rejects.toMatchObject({ code: "signup_paused", status: 503 });

    const t = await makeTenant("Ops AI");
    await asTenant(t.id, () => prisma.tenantAiSettings.create({ data: { tenantId: t.id, enabled: true, consentAt: new Date() } }));
    await asPlatform(() => setFlag({ key: "ai", tenant: t.id, enabled: false, actorId: actor.userId }));
    expect((await asTenant(t.id, () => tenantAiStatus(t.id))).reason).toBe("ai_paused");
    const parse = vi.fn();
    const r = await asTenant(t.id, () =>
      runStructured({
        tenantId: t.id,
        feature: "test",
        promptVersion: "v1",
        system: "s",
        user: "u",
        schema: { "~standard": { version: 1, vendor: "test", validate: (v: unknown) => ({ value: v }) } },
        effort: "low",
        client: { beta: { messages: { parse } } } as never,
      }),
    );
    expect(r).toEqual({ ok: false, reason: "ai_paused" });
    expect(parse).not.toHaveBeenCalled();
    await asPlatform(() => prisma.featureFlag.deleteMany({}));
    invalidateFlags();
  });

  it("global maintenance locks every workspace with the message", async () => {
    const t = { status: "ACTIVE", settingsJson: {} };
    expect(await globalMaintenance()).toBeNull();
    assertTenantOpen(t, "admin", { maintenanceMessage: await globalMaintenance() });
    const res = await asPlatform(() =>
      putFlag(req("/api/platform/operations/flags/maintenance", "PUT", { tenant: null, enabled: true, message: "Back at 22:00 WAT." }), withId({ key: "maintenance" })),
    );
    expect(res.status).toBe(200);
    const message = await globalMaintenance();
    expect(message).toBe("Back at 22:00 WAT.");
    expect(() => assertTenantOpen(t, "client", { maintenanceMessage: message })).toThrow(expect.objectContaining({ code: "maintenance_mode", status: 503, message: "Back at 22:00 WAT." }));
    expect(await lastAudit("ops.flag.set", "maintenance:global")).toBeTruthy();

    const overview = await asPlatform(() => overviewRoute(req("/api/platform/operations", "GET")));
    const body = await overview.json();
    expect(body.data.maintenance.global).toBe("Back at 22:00 WAT.");
    expect(body.data.flags.map((f: { key: string }) => f.key)).toEqual(["signups", "ai", "maintenance"]);
    await asPlatform(() => prisma.featureFlag.deleteMany({}));
    invalidateFlags();
  });
});

describe("CON-011 queue: retry and discard", () => {
  it("retries a dead item, skips a retrying item's wait, discards with a reason; all audited", async () => {
    const t = await makeTenant("Ops Queue");
    const mk = (data: { status: "PENDING" | "DEAD" | "DONE"; attempts: number; availableAt?: Date }) =>
      asPlatform(() => prisma.outboxEvent.create({ data: { type: TYPE, tenantId: t.id, payload: { n: 1 }, lastError: "smtp down", ...data } }));
    const dead = await mk({ status: "DEAD", attempts: 8 });
    const later = new Date(Date.now() + 3_600_000);
    const retrying = await mk({ status: "PENDING", attempts: 2, availableAt: later });
    const fresh = await mk({ status: "PENDING", attempts: 0 });
    const done = await mk({ status: "DONE", attempts: 1 });

    let res: Response = await asPlatform(() => retryRoute(req(`/x`, "POST"), withId({ id: dead.id })));
    expect(res.status).toBe(200);
    expect(await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { id: dead.id } }))).toMatchObject({ status: "PENDING", attempts: 0, lastError: null });
    expect(await lastAudit("ops.outbox.retry", dead.id)).toMatchObject({ tenantId: t.id, actorId: actor.userId });

    res = await asPlatform(() => retryRoute(req(`/x`, "POST"), withId({ id: retrying.id })));
    expect((await res.json()).data.mode).toBe("retry_now");
    expect((await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { id: retrying.id } }))).availableAt.getTime()).toBeLessThan(later.getTime());

    // Healthy or delivered items are not "failed".
    for (const id of [fresh.id, done.id]) {
      res = await asPlatform(() => retryRoute(req(`/x`, "POST"), withId({ id })));
      expect((await res.json()).error.code).toBe("outbox_not_retryable");
    }

    res = await asPlatform(() => discardRoute(req(`/x`, "POST", { reason: "" }), withId({ id: retrying.id })));
    expect(res.status).toBe(400);
    res = await asPlatform(() => discardRoute(req(`/x`, "POST", { reason: "Customer closed the account" }), withId({ id: retrying.id })));
    expect(res.status).toBe(200);
    const discarded = await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { id: retrying.id } }));
    expect(discarded.status).toBe("DISCARDED");
    expect(discarded.lastError).toContain("Customer closed the account");
    expect((await lastAudit("ops.outbox.discard", retrying.id))?.afterJson).toMatchObject({ status: "DISCARDED", reason: "Customer closed the account" });
    // A discarded item is final.
    res = await asPlatform(() => discardRoute(req(`/x`, "POST", { reason: "again" }), withId({ id: retrying.id })));
    expect((await res.json()).error.code).toBe("outbox_not_discardable");
    res = await asPlatform(() => discardRoute(req(`/x`, "POST", { reason: "not failed" }), withId({ id: fresh.id })));
    expect(res.status).toBe(409);

    // A relay holding the item (lock in the future) blocks discard.
    const held = await mk({ status: "DEAD", attempts: 8 });
    await asPlatform(() => prisma.outboxEvent.update({ where: { id: held.id }, data: { lockedUntil: new Date(Date.now() + 60_000) } }));
    res = await asPlatform(() => discardRoute(req(`/x`, "POST", { reason: "held" }), withId({ id: held.id })));
    expect(res.status).toBe(409);

    const overview = await (await asPlatform(() => overviewRoute(req("/api/platform/operations", "GET")))).json();
    expect(overview.data.outbox.counts.discarded).toBeGreaterThanOrEqual(1);
    expect(overview.data.outbox.failing.some((e: { id: string }) => e.id === held.id)).toBe(true);
  });
});

describe("CON-011 scheduled jobs and webhook replay", () => {
  it("shows last/next run and runs a job once per manual slot", async () => {
    const calls: Date[] = [];
    const jobs: Job[] = [
      { name: "ops-test-ok", schedule: { kind: "every", minutes: 10 }, run: async (now) => { calls.push(now); return { n: 1 }; } },
      { name: "ops-test-off", schedule: { kind: "daily", at: "06:00" }, enabled: () => false, run: async () => undefined },
      { name: "ops-test-bad", schedule: { kind: "daily", at: "23:00" }, run: async () => { throw new Error("db timeout"); } },
    ];
    const now = new Date("2026-12-23T10:05:30Z"); // 11:05 Lagos
    let view = await asPlatform(() => jobsOverview(now, jobs));
    expect(view.map((j) => [j.name, j.status, j.dueNow])).toEqual([["ops-test-ok", "never", true], ["ops-test-off", "off", false], ["ops-test-bad", "never", false]]);
    expect(view[1].nextRunAt).toBeNull();

    expect(await asPlatform(() => runJobNow("ops-test-ok", now, jobs))).toMatchObject({ ok: true, slot: "manual:2026-12-23T10:05" });
    await expect(asPlatform(() => runJobNow("ops-test-ok", now, jobs))).rejects.toMatchObject({ code: "job_already_running" });
    expect(calls).toHaveLength(1);
    await expect(asPlatform(() => runJobNow("ops-test-off", now, jobs))).rejects.toMatchObject({ code: "job_disabled" });
    expect(await asPlatform(() => runJobNow("ops-test-bad", now, jobs))).toMatchObject({ ok: false, error: "db timeout" });

    view = await asPlatform(() => jobsOverview(now, jobs));
    expect(view[0]).toMatchObject({ status: "ok", schedule: "Every 10 minutes", nextRunAt: now.toISOString() });
    expect(view[2]).toMatchObject({ status: "failed", nextRunAt: "2026-12-23T22:00:00.000Z" }); // 23:00 Lagos today

    const res = await asPlatform(() => runJobRoute(req("/x", "POST"), withId({ name: "no-such-job" })));
    expect((await res.json()).error.code).toBe("job_not_found");
  });

  it("replays a failed stored Yusr event once and audits it; other providers can't be replayed", async () => {
    const e = await asPlatform(() =>
      prisma.webhookEvent.create({
        data: {
          provider: "yusr",
          eventId: uniq("evt_"),
          type: "transaction.paid",
          payload: { id: "x", type: "transaction.paid", data: { transaction: { id: "txn_none", reference: "not-ours", status: "paid", amount_received: 1, currency: "NGN" } } },
          attempts: 2,
          lastError: "boom",
        },
      }),
    );
    let res: Response = await asPlatform(() => replayRoute(req("/x", "POST"), withId({ id: e.id })));
    expect((await res.json()).data.outcome).toBe("ignored_unknown_reference");
    expect((await lastAudit("ops.webhook.replay", e.id))?.afterJson).toMatchObject({ outcome: "ignored_unknown_reference" });
    res = await asPlatform(() => replayRoute(req("/x", "POST"), withId({ id: e.id })));
    expect((await res.json()).error.code).toBe("already_processed");

    const other = await asPlatform(() => prisma.webhookEvent.create({ data: { provider: "paystack", eventId: uniq("ps_"), type: "charge.success", payload: {} } }));
    res = await asPlatform(() => replayRoute(req("/x", "POST"), withId({ id: other.id })));
    expect((await res.json()).error.code).toBe("replay_unsupported");
    await asPlatform(() => prisma.webhookEvent.delete({ where: { id: other.id } }));
  });
});
