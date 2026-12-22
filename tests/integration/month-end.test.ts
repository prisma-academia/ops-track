import { describe, expect, it } from "vitest";
import type { TenantActor } from "@/lib/auth/permissions";
import { actOnPeriod, assertPeriodOpen, periodState } from "@/lib/finance/periods";
import { assertDayEditable } from "@/lib/station/day";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

describe("FIN-005 month-end close", () => {
  it("closes only when the checklist is clear, locks the month, and reopens with a reason", async () => {
    const t = await makeTenant("Close Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x" } as never });
      const actor: TenantActor = { kind: "tenant", userId: owner.id, tenantId: t.id, isOwner: true, organizationId: null, activeModules: ["STATION"], permissions: new Set() };
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, name: "Main Road", code: uniq("ST") } });
      const period = "2026-10";
      const day = await prisma.stationDay.create({ data: { tenantId: t.id, stationId: station.id, businessDate: new Date("2026-10-15T00:00:00Z"), status: "SUBMITTED" } as never });

      const s0 = await periodState(t.id, period);
      expect(s0.status).toBe("OPEN");
      expect(s0.checklist.find((c) => c.key === "station_days")?.open).toBe(1);
      await expect(actOnPeriod(actor, "2099-01", "start_close")).rejects.toMatchObject({ code: "period_not_ended" });
      await expect(actOnPeriod({ ...actor, isOwner: false }, period, "start_close")).rejects.toMatchObject({ status: 403 });

      await actOnPeriod(actor, period, "start_close");
      await expect(actOnPeriod(actor, period, "close")).rejects.toMatchObject({ code: "checklist_incomplete" });

      await prisma.stationDay.update({ where: { id: day.id }, data: { status: "APPROVED" } });
      const closed = await actOnPeriod(actor, period, "close");
      expect(closed.status).toBe("CLOSED");

      await expect(assertPeriodOpen(t.id, "2026-10-20")).rejects.toMatchObject({ code: "period_closed" });
      await expect(assertDayEditable(t.id, station.id, "2026-10-20")).rejects.toMatchObject({ code: "period_closed" });
      await expect(assertPeriodOpen(t.id, "2026-11-02")).resolves.toBeUndefined();

      await expect(actOnPeriod(actor, period, "reopen", { reason: "" })).rejects.toMatchObject({ code: "validation_error" });
      const reopened = await actOnPeriod(actor, period, "reopen", { reason: "Late supplier invoice" });
      expect(reopened.status).toBe("REOPENED");
      await expect(assertDayEditable(t.id, station.id, "2026-10-20")).resolves.toBeUndefined();
      expect(await prisma.stateTransition.count({ where: { tenantId: t.id, aggregateType: "AccountingPeriod" } })).toBe(3);
    });
  });
});
