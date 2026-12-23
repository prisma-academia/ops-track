import { describe, expect, it } from "vitest";
import { applyTenantTransition, archiveAfterDays, archiveLongSuspended, tenantMachine } from "@/lib/tenant/lifecycle";
import { loadTenantGate } from "@/lib/tenant/gate-cache";
import { asPlatform, makeTenant, prisma } from "./helpers";

const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as { code: string }).code);
const DAY = 86_400_000;

describe("TEN-002 tenant lifecycle", () => {
  it("follows the L1 rules, needs a reason, stamps and logs every change", async () => {
    expect(tenantMachine.contract()).toEqual([
      { action: "suspend", from: ["ACTIVE"], to: "SUSPENDED" },
      { action: "archive", from: ["ACTIVE", "SUSPENDED"], to: "ARCHIVED" },
      { action: "restore", from: ["SUSPENDED", "ARCHIVED"], to: "ACTIVE" },
      { action: "schedule_deletion", from: ["SUSPENDED", "ARCHIVED"], to: "PENDING_DELETION" },
      { action: "cancel_deletion", from: ["PENDING_DELETION"], to: "ARCHIVED" },
    ]);
    expect(archiveAfterDays({})).toBe(90);
    expect(archiveAfterDays({ TENANT_ARCHIVE_AFTER_DAYS: "30" })).toBe(30);

    const t = await makeTenant("Lifecycle Co");
    await asPlatform(async () => {
      expect(await code(applyTenantTransition({ tenantId: t.id, action: "suspend", reason: " ", actorId: "p1" }))).toBe("validation_error");
      expect(await code(applyTenantTransition({ tenantId: t.id, action: "restore", reason: null, actorId: "p1" }))).toBe("invalid_transition");
      const s = await applyTenantTransition({ tenantId: t.id, action: "suspend", reason: "Chargeback", actorId: "p1" });
      expect(s).toMatchObject({ status: "SUSPENDED", statusReason: "Chargeback" });
      expect(s.suspendedAt).toBeTruthy();
      expect(await code(applyTenantTransition({ tenantId: t.id, action: "suspend", reason: "again", actorId: "p1" }))).toBe("invalid_transition");
      const r = await applyTenantTransition({ tenantId: t.id, action: "restore", reason: null, actorId: "p1" });
      expect(r).toMatchObject({ status: "ACTIVE", suspendedAt: null });
      const log = await prisma.stateTransition.findMany({ where: { aggregateType: "Tenant", aggregateId: t.id }, orderBy: { createdAt: "asc" }, select: { action: true, reason: true } });
      expect(log).toEqual([{ action: "suspend", reason: "Chargeback" }, { action: "restore", reason: null }]);
    });
  });

  it("archives workspaces suspended past the window, and only those", async () => {
    const old = await makeTenant("Long Suspended");
    const recent = await makeTenant("Recently Suspended");
    const now = new Date();
    await asPlatform(async () => {
      await applyTenantTransition({ tenantId: old.id, action: "suspend", reason: "Unpaid", actorId: "p1", now: new Date(now.getTime() - 91 * DAY) });
      await applyTenantTransition({ tenantId: recent.id, action: "suspend", reason: "Unpaid", actorId: "p1", now: new Date(now.getTime() - 10 * DAY) });
      await archiveLongSuspended(now, 90);
      const [o, r] = await Promise.all([old, recent].map((x) => prisma.tenant.findUniqueOrThrow({ where: { id: x.id }, select: { status: true, archivedAt: true, statusReason: true } })));
      expect(o).toMatchObject({ status: "ARCHIVED", statusReason: "Suspended for more than 90 days" });
      expect(r.status).toBe("SUSPENDED");
    });
  });

  it("ARCH-010: a status change is seen at once, not after the cache expires", async () => {
    const t = await makeTenant("Cached Co");
    await asPlatform(async () => {
      expect((await loadTenantGate(t.id))?.status).toBe("ACTIVE");
      // A write that bypasses the lifecycle is not seen until the cache expires…
      await prisma.tenant.update({ where: { id: t.id }, data: { status: "ARCHIVED" } });
      expect((await loadTenantGate(t.id))?.status).toBe("ACTIVE");
      await prisma.tenant.update({ where: { id: t.id }, data: { status: "ACTIVE" } });
      // …but a lifecycle change invalidates it immediately.
      await applyTenantTransition({ tenantId: t.id, action: "suspend", reason: "Fraud review", actorId: "p1" });
      expect((await loadTenantGate(t.id))?.status).toBe("SUSPENDED");
    });
  });
});
