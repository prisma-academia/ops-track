import { describe, expect, it } from "vitest";
import type { TenantActor } from "@/lib/auth/permissions";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { actOnDay, assertDayEditable, autoLockDays, openDay, stationDayMachine } from "@/lib/station/day";
import { addTender, removeTender } from "@/lib/station/tenders";
import { runWithContext } from "@/lib/db/tenant-context";
import { drainOutbox } from "@/lib/outbox/relay";
import { outboxRegistry } from "@/lib/outbox/registry";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const DAY = "2026-12-20";
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+01:00`); // Lagos

async function setup() {
  const t = await makeTenant("Day One Fuels");
  return runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Kano Road" } });
    const tank = await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33000 } });
    const mk = (perms: string[], isOwner = false) =>
      prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", isOwner, stationPermissions: perms } as never });
    const [operator, approver, owner] = await Promise.all([
      mk([PERMISSIONS.TENANT_STATION_DAY_OPERATE.key]),
      mk([PERMISSIONS.TENANT_STATION_DAY_APPROVE.key]),
      mk([], true),
    ]);
    const actor = (u: { id: string; isOwner: boolean; stationPermissions: string[] }): TenantActor => ({
      kind: "tenant",
      userId: u.id,
      tenantId: t.id,
      isOwner: u.isOwner,
      organizationId: null,
      activeModules: ["STATION"],
      permissions: new Set(u.stationPermissions),
    });
    return { tenantId: t.id, station, tank, operator: actor(operator), approver: actor(approver), owner: actor(owner) };
  });
}

describe("STN-001 station day", () => {
  it("contract matches the L3 lifecycle", () => {
    expect(stationDayMachine.allowed("OPEN")).toEqual(["start_close"]);
    expect(stationDayMachine.allowed("UNDER_REVIEW")).toEqual(["approve", "return"]);
    expect(stationDayMachine.next("RETURNED", "submit")).toBe("SUBMITTED");
    expect(() => stationDayMachine.next("LOCKED", "reopen")).toThrow(/Can't reopen/);
  });

  it("opens, refuses an unready submit, freezes the date, needs a second approver, reopens and auto-locks", async () => {
    const f = await setup();
    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, async () => {
      const day = await openDay(f.operator, f.station.id, DAY);
      expect(day.status).toBe("OPEN");
      expect((await openDay(f.operator, f.station.id, DAY)).id).toBe(day.id); // idempotent

      await expect(actOnDay(f.operator, day.id, "submit")).rejects.toMatchObject({ code: "invalid_transition" });
      await actOnDay(f.operator, day.id, "start_close");

      // A tank dipped that day but not closed for the day blocks submission.
      const session = await prisma.dippingSession.create({ data: { tenantId: f.tenantId, tankId: f.tank.id, stationId: f.station.id, openingLiters: 20000, pricePerLiter: 950, openedAt: at("07:00") } });
      await expect(actOnDay(f.operator, day.id, "submit")).rejects.toMatchObject({ code: "day_not_ready", message: expect.stringContaining("PMS 1") });

      const sale = await prisma.salesLog.create({
        data: { tenantId: f.tenantId, stationId: f.station.id, recordedById: f.operator.userId, productType: "PMS", litersSold: 4000, pricePerLiter: 950, amountPos: 1_000_000, amountTransfer: 500_000, logDate: new Date(`${DAY}T00:00:00Z`) },
      });
      await prisma.dippingClosing.create({ data: { tenantId: f.tenantId, sessionId: session.id, closingLiters: 16000, reason: "END_OF_DAY", appliedPrice: 950, recordedAt: at("21:00"), generateddeliveryId: sale.id } });

      // STN-004: no tenders → can't submit; ₦60,000 short beyond the ₦1,000 tolerance → needs an explanation.
      await expect(actOnDay(f.operator, day.id, "submit")).rejects.toMatchObject({ code: "day_not_ready", message: expect.stringContaining("paid") });
      const cash = await addTender(f.operator, f.station.id, day.id, { method: "CASH", amount: 2_240_000 });
      await addTender(f.operator, f.station.id, day.id, { method: "POS", amount: 1_000_000, reference: "Terminal 1" });
      await addTender(f.operator, f.station.id, day.id, { method: "TRANSFER", amount: 500_000 });
      await expect(actOnDay(f.operator, day.id, "submit")).rejects.toMatchObject({ code: "explanation_required", message: expect.stringContaining("short by ₦60,000") });
      await removeTender(f.operator, f.station.id, day.id, cash.id);
      await addTender(f.operator, f.station.id, day.id, { method: "CASH", amount: 2_300_000 });

      const submitted = await actOnDay(f.operator, day.id, "submit", { version: 2 });
      expect(submitted.status).toBe("SUBMITTED");
      const summary = submitted.summary as { sales: { litres: number; amount: number }; expectedCash: number; tanks: Array<{ litresSold: number }> };
      expect(summary.sales).toMatchObject({ litres: 4000, amount: 3_800_000 });
      expect(summary.expectedCash).toBe(2_300_000);
      expect(summary.tanks[0].litresSold).toBe(4000);
      expect((submitted.summary as { tenders: { total: number; shortOver: number } }).tenders).toMatchObject({ total: 3_800_000, shortOver: 0 });
      await expect(addTender(f.operator, f.station.id, day.id, { method: "CASH", amount: 1 })).rejects.toMatchObject({ code: "day_frozen" });

      // The date is frozen for data entry, but payments can still be verified.
      await expect(assertDayEditable(f.tenantId, f.station.id, at("12:00"))).rejects.toMatchObject({ code: "day_frozen" });
      await assertDayEditable(f.tenantId, f.station.id, DAY, { reviewing: true });
      await assertDayEditable(f.tenantId, f.station.id, "2026-12-21");

      // Stale screens, wrong people, unfinished checks.
      await expect(actOnDay(f.approver, day.id, "approve", { version: 2 })).rejects.toMatchObject({ code: "stale_version" });
      await expect(actOnDay(f.operator, day.id, "approve")).rejects.toMatchObject({ status: 403 });
      await expect(actOnDay(f.approver, day.id, "approve")).rejects.toMatchObject({ code: "day_not_ready" });
      await prisma.salesLog.update({ where: { id: sale.id }, data: { status: "APPROVED" } });
      await actOnDay(f.approver, day.id, "start_review");
      const approved = await actOnDay(f.approver, day.id, "approve");
      expect(approved).toMatchObject({ status: "APPROVED", approvedById: f.approver.userId });

      await expect(actOnDay(f.approver, day.id, "reopen", { reason: "x" })).rejects.toMatchObject({ status: 403 });
      await expect(actOnDay(f.owner, day.id, "reopen")).rejects.toMatchObject({ code: "validation_error" });
      await actOnDay(f.owner, day.id, "reopen", { reason: "POS total keyed wrong" });
      await assertDayEditable(f.tenantId, f.station.id, at("12:00")); // editable again
      await actOnDay(f.operator, day.id, "submit");
      // The owner may approve; the policy allows owners to approve their own submissions too.
      await actOnDay(f.owner, day.id, "approve");

      // A new day can't be opened while an earlier one is still open.
      const d2 = await openDay(f.operator, f.station.id, "2026-12-21");
      await expect(openDay(f.operator, f.station.id, "2026-12-22")).rejects.toMatchObject({ code: "day_not_ready" });
      await prisma.stationDay.delete({ where: { id: d2.id } });

      const log = await prisma.stateTransition.findMany({ where: { aggregateId: day.id }, orderBy: { createdAt: "asc" } });
      expect(log.map((l) => l.action)).toEqual(["open", "start_close", "submit", "start_review", "approve", "reopen", "submit", "approve"]);
    });

    // Submitted → approvers are told in-app.
    await asPlatform(() => drainOutbox(outboxRegistry(), { batch: 500 }));
    const notes = await asPlatform(() => prisma.notificationDelivery.findMany({ where: { tenantId: f.tenantId, userId: f.approver.userId }, include: { message: true } }));
    expect(notes.some((n) => n.message.title.includes("ready for review"))).toBe(true);

    // Not yet 7 days old: stays approved. After: locked.
    await asPlatform(() => autoLockDays(new Date("2026-12-24T12:00:00Z")));
    expect((await asPlatform(() => prisma.stationDay.findFirstOrThrow({ where: { stationId: f.station.id } }))).status).toBe("APPROVED");
    await asPlatform(() => autoLockDays(new Date("2026-12-28T12:00:00Z")));
    expect((await asPlatform(() => prisma.stationDay.findFirstOrThrow({ where: { stationId: f.station.id } }))).status).toBe("LOCKED");
  });

  it("the submitter can't approve their own day unless they are an owner", async () => {
    const f = await setup();
    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, async () => {
      const both: TenantActor = { ...f.operator, permissions: new Set([PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key]) };
      const day = await openDay(both, f.station.id, DAY);
      await actOnDay(both, day.id, "start_close");
      await actOnDay(both, day.id, "submit");
      await expect(actOnDay(both, day.id, "approve")).rejects.toMatchObject({ code: "self_approval" });
      await actOnDay(f.approver, day.id, "approve");
    });
  });
});
