import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string> } | null = null;
vi.mock("@/lib/auth/org-scope", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/org-scope")>()),
  resolveActiveOrgId: vi.fn(async () => null),
}));
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as actRoute } from "@/app/api/tenant/tickets/[id]/exception/route";
import { GET as inboxRoute } from "@/app/api/tenant/exceptions/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { actOnException, escalateOverdue, exceptionMachine } from "@/lib/exceptions/service";
import { EXCEPTION_RULES, dueAtFor, effectiveDueAt, isOverdue } from "@/lib/exceptions/rules";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as { code: string }).code);
const H = 3_600_000;

async function setup() {
  const t = await makeTenant("Exceptions Co");
  return asPlatform(async () => {
    const mk = (firstName: string, isOwner = false) =>
      prisma.tenantUser.create({ data: { tenantId: t.id, email: `${firstName}-${uniq("")}@example.com`, passwordHash: "x", firstName, isOwner, activeModules: ["STATION"] } });
    const [owner, manager, auditor] = [await mk("Owner", true), await mk("Manager"), await mk("Auditor")];
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Main Road" } });
    const raise = (category: "CASH_DISCREPANCY" | "EQUIPMENT_FAULT", createdAt?: Date) =>
      prisma.ticket.create({ data: { tenantId: t.id, stationId: st.id, raisedById: manager.id, category, severity: EXCEPTION_RULES[category].severity, title: `${category} ${uniq("")}`, description: "x", ...(createdAt ? { createdAt } : {}) } });
    return { t, owner, manager, auditor, raise };
  });
}

describe("EXC-001 exceptions", () => {
  it("SLA rules: stored deadline wins, else raised time + severity SLA", () => {
    const at = new Date("2026-12-01T08:00:00Z");
    expect(dueAtFor("CRITICAL", at).toISOString()).toBe("2026-12-01T12:00:00.000Z");
    expect(effectiveDueAt({ dueAt: null, createdAt: at, severity: "HIGH" }).getTime()).toBe(at.getTime() + 24 * H);
    expect(isOverdue({ dueAt: null, createdAt: at, severity: "HIGH", status: "OPEN" }, new Date(at.getTime() + 25 * H))).toBe(true);
    expect(isOverdue({ dueAt: null, createdAt: at, severity: "HIGH", status: "RESOLVED" }, new Date(at.getTime() + 25 * H))).toBe(false);
    expect(exceptionMachine.allowed("RESOLVED")).toEqual(["verify", "reject_resolution"]);
  });

  it("triage → investigate → resolve (typed) → verify by someone else", async () => {
    const { t, owner, manager, auditor, raise } = await setup();
    await asPlatform(async () => {
      const x = await raise("CASH_DISCREPANCY");
      const base = { tenantId: t.id, ticketId: x.id };
      const tri = await actOnException({ ...base, action: "triage", actorId: owner.id, ownerId: manager.id, severity: "CRITICAL" });
      expect(tri).toMatchObject({ status: "TRIAGED", severity: "CRITICAL", ownerId: manager.id });
      expect(tri.dueAt!.getTime() - Date.now()).toBeLessThanOrEqual(4 * H);
      await actOnException({ ...base, action: "investigate", actorId: manager.id });
      // Resolution must be one the category allows, with a remark.
      expect(await code(actOnException({ ...base, action: "resolve", actorId: manager.id, resolutionType: "REPAIRED", remark: "x" }))).toBe("validation_error");
      expect(await code(actOnException({ ...base, action: "resolve", actorId: manager.id, resolutionType: "FOUND" }))).toBe("remark_required");
      const res = await actOnException({ ...base, action: "resolve", actorId: manager.id, resolutionType: "FOUND", remark: "Cash was in the second safe" });
      expect(res).toMatchObject({ status: "RESOLVED", resolutionType: "FOUND", resolvedById: manager.id });
      // The resolver cannot verify their own resolution.
      expect(await code(actOnException({ ...base, action: "verify", actorId: manager.id }))).toBe("sod_self_review");
      const closed = await actOnException({ ...base, action: "verify", actorId: auditor.id });
      expect(closed).toMatchObject({ status: "CLOSED", verifiedById: auditor.id });
      expect(await code(actOnException({ ...base, action: "triage", actorId: owner.id }))).toBe("invalid_transition");
      const log = await prisma.stateTransition.findMany({ where: { aggregateType: "Exception", aggregateId: x.id }, orderBy: { createdAt: "asc" }, select: { action: true } });
      expect(log.map((l) => l.action)).toEqual(["triage", "investigate", "resolve", "verify"]);
    });
  });

  it("a rejected resolution goes back to investigation with a new deadline", async () => {
    const { t, manager, auditor, raise } = await setup();
    await asPlatform(async () => {
      const x = await raise("EQUIPMENT_FAULT");
      const base = { tenantId: t.id, ticketId: x.id };
      await actOnException({ ...base, action: "resolve", actorId: manager.id, resolutionType: "REPAIRED", remark: "Fixed" });
      expect(await code(actOnException({ ...base, action: "reject_resolution", actorId: auditor.id }))).toBe("remark_required");
      const back = await actOnException({ ...base, action: "reject_resolution", actorId: auditor.id, remark: "Pump still leaks" });
      expect(back).toMatchObject({ status: "INVESTIGATING", resolutionType: null, resolvedById: null });
    });
  });

  it("escalates only exceptions past their SLA and tells the owners", async () => {
    const { t, owner, manager, raise } = await setup();
    await asPlatform(async () => {
      const now = new Date();
      const late = await raise("CASH_DISCREPANCY", new Date(now.getTime() - 25 * H)); // HIGH: 24 h
      const fresh = await raise("CASH_DISCREPANCY", new Date(now.getTime() - 2 * H));
      const triaged = await raise("EQUIPMENT_FAULT", new Date(now.getTime() - 100 * H)); // would be late, but…
      await actOnException({ tenantId: t.id, ticketId: triaged.id, action: "triage", actorId: owner.id, ownerId: manager.id }); // …triage resets the clock
      await escalateOverdue(now);
      const st = async (id: string) => (await prisma.ticket.findUniqueOrThrow({ where: { id } })).status;
      expect(await st(late.id)).toBe("ESCALATED");
      expect(await st(fresh.id)).toBe("OPEN");
      expect(await st(triaged.id)).toBe("TRIAGED");
      const l = await prisma.ticket.findUniqueOrThrow({ where: { id: late.id } });
      expect(l.escalationLevel).toBe(1);
      const note = await prisma.notificationDelivery.findFirst({ where: { tenantId: t.id, userId: owner.id }, select: { id: true } });
      expect(note).toBeTruthy();
      // Picking it up restarts the clock; it isn't escalated again on the next run.
      await actOnException({ tenantId: t.id, ticketId: late.id, action: "investigate", actorId: manager.id });
      await escalateOverdue(now);
      expect(await st(late.id)).toBe("INVESTIGATING");
    });
  });

  it("routes: inbox lists overdue first; actions validate and apply", async () => {
    const { t, owner, manager, raise } = await setup();
    const now = Date.now();
    const [, late] = await asPlatform(async () => [await raise("EQUIPMENT_FAULT"), await raise("CASH_DISCREPANCY", new Date(now - 30 * H))]);
    actor = { kind: "tenant", tenantId: t.id, userId: manager.id, isOwner: false, permissions: new Set() };
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const inbox = await (await inboxRoute(new Request("http://opstrack.test/api/tenant/exceptions"))).json();
      expect(inbox.data.counts).toMatchObject({ total: 2, overdue: 1 });
      expect(inbox.data.items[0]).toMatchObject({ id: late.id, overdue: true });
      const post = (body: unknown) => actRoute(new Request("http://opstrack.test/x", { method: "POST", body: JSON.stringify(body) }), { params: Promise.resolve({ id: late.id }) });
      expect((await post({ action: "close_it" })).status).toBe(400);
      const r = await post({ action: "triage", ownerId: owner.id, severity: "LOW" });
      expect(r.status).toBe(200);
      expect((await r.json()).data.ticket).toMatchObject({ status: "TRIAGED", severity: "LOW", ownerId: owner.id });
    });
  });
});
