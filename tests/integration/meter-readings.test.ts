import { describe, expect, it, vi } from "vitest";
import type { TenantActor } from "@/lib/auth/permissions";

let actor: TenantActor | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as openShift } from "@/app/api/tenant/stations/[id]/shifts/route";
import { POST as closeShift } from "@/app/api/tenant/stations/[id]/shifts/[shiftId]/close/route";
import { actOnDay, computeDaySummary, openDay } from "@/lib/station/day";
import { saveTenantPolicy, DEFAULT_POLICY } from "@/lib/tenant/policy";
import { addTender } from "@/lib/station/tenders";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const DAY = "2026-12-19";

async function setup() {
  const t = await makeTenant("Meter Mart");
  return runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Zaria Road" } });
    const tank = await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33000 } });
    const pump = await prisma.pump.create({ data: { tenantId: t.id, stationId: station.id, tankId: tank.id, name: "Pump 1" } });
    const [n1, n2] = await Promise.all(["A", "B"].map((name) => prisma.nozzle.create({ data: { tenantId: t.id, pumpId: pump.id, name: `Nozzle ${name}` } })));
    const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
    actor = { kind: "tenant", userId: owner.id, tenantId: t.id, isOwner: true, organizationId: null, activeModules: ["STATION"], permissions: new Set() };
    return { tenantId: t.id, station, tank, n1, n2, owner };
  });
}

type Res = { data?: { shiftLog: { id: string; meterResetReason: string | null }; unmeteredLitres: number; previousClosingMeter: number | null }; error?: { code: string; message: string } };
async function call(tenantId: string, fn: () => Promise<Response>) {
  const res = await runWithContext({ mode: "tenant-admin", tenantId }, fn);
  return { status: res.status, body: (await res.json()) as Res };
}
const req = (url: string, body: unknown) => new Request(`http://acme.opstrack.test${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("STN-003 meter readings", () => {
  it("continues from the last reading, needs a reason to go back, flags unmetered litres, and feeds the day", async () => {
    const f = await setup();
    const open = (nozzleId: string, openingMeter: number, extra: object = {}) =>
      call(f.tenantId, () => openShift(req(`/api/tenant/stations/${f.station.id}/shifts`, { nozzleId, attendantId: f.owner.id, openingMeter, shiftDate: DAY, ...extra }), { params: Promise.resolve({ id: f.station.id }) }));
    const close = (shiftId: string, closingMeter: number) =>
      call(f.tenantId, () =>
        closeShift(req(`/api/tenant/stations/${f.station.id}/shifts/${shiftId}/close`, { closingMeter, declaredCash: 0, declaredPos: 0, declaredTransfer: 0 }), { params: Promise.resolve({ id: f.station.id, shiftId }) }),
      );

    const a = await open(f.n1.id, 1000);
    expect(a.status).toBe(200);
    expect(a.body.data?.previousClosingMeter).toBeNull();
    expect((await open(f.n1.id, 1000)).body.error?.code).toBe("active_shift_exists");
    expect((await close(a.body.data!.shiftLog.id, 1500)).status).toBe(200);

    const back = await open(f.n1.id, 1400);
    expect(back.status).toBe(409);
    expect(back.body.error?.code).toBe("meter_below_previous");
    const reset = await open(f.n1.id, 0, { meterResetReason: "Totaliser replaced by technician" });
    expect(reset.body.data?.shiftLog.meterResetReason).toBe("Totaliser replaced by technician");
    await close(reset.body.data!.shiftLog.id, 300);

    const jump = await open(f.n1.id, 450);
    expect(jump.body.data?.unmeteredLitres).toBe(150);

    // Two devices opening the same nozzle at once: exactly one wins.
    const race = await Promise.all([open(f.n2.id, 10), open(f.n2.id, 10)]);
    expect(race.map((r) => r.status).sort()).toEqual([200, 400]);

    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, async () => {
      const summary = await computeDaySummary(f.tenantId, f.station.id, DAY, "Africa/Lagos");
      expect(summary.meters.litres).toBe(800);
      expect(summary.tanks[0]).toMatchObject({ meterLitres: 800, litresSold: 0, dipMinusMeter: -800 });
      expect(summary.meters.openShifts).toHaveLength(2);

      // Meter mode: open shifts block submission.
      await saveTenantPolicy({ tenantId: f.tenantId, policy: { ...DEFAULT_POLICY, measurementMode: "METER" }, createdById: null });
      const day = await openDay(actor!, f.station.id, DAY);
      await actOnDay(actor!, day.id, "start_close");
      await expect(actOnDay(actor!, day.id, "submit")).rejects.toMatchObject({ code: "day_not_ready", message: expect.stringContaining("Pump 1") });
    });
    for (const s of await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, () => prisma.shiftLog.findMany({ where: { closingMeter: null, nozzle: { pump: { stationId: f.station.id } } } }))) {
      await close(s.id, Number(s.openingMeter) + 100);
    }
    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, async () => {
      const day = await prisma.stationDay.findFirstOrThrow({ where: { stationId: f.station.id } });
      expect((await actOnDay(actor!, day.id, "submit")).status).toBe("SUBMITTED");
      // STN-005: meters show litres the dips don't → one inventory exception for the tank.
      const raised = await prisma.ticket.findMany({ where: { stationDayId: day.id }, include: { varianceLog: true } });
      expect(raised).toHaveLength(1);
      expect(raised[0]).toMatchObject({ category: "INVENTORY_VARIANCE", status: "OPEN" });
      expect(raised[0].varianceLog?.varianceType).toBe("DIP_VS_METER");
      // Returned, dips recorded to match the meters, resubmitted: the exception resolves itself instead of duplicating.
      await actOnDay(actor!, day.id, "return", { reason: "Record the dips" });
      const meterLitres = (await computeDaySummary(f.tenantId, f.station.id, DAY, "Africa/Lagos")).meters.litres;
      const session = await prisma.dippingSession.create({ data: { tenantId: f.tenantId, tankId: f.tank.id, stationId: f.station.id, openingLiters: 20000, pricePerLiter: 0, openedAt: new Date(`${DAY}T07:00:00+01:00`), status: "COMPLETED" } });
      const sale = await prisma.salesLog.create({ data: { tenantId: f.tenantId, stationId: f.station.id, recordedById: f.owner.id, productType: "PMS", litersSold: meterLitres, pricePerLiter: 0, amountPos: 0, amountTransfer: 0, logDate: new Date(`${DAY}T00:00:00Z`) } });
      await prisma.dippingClosing.create({ data: { tenantId: f.tenantId, sessionId: session.id, closingLiters: 20000 - meterLitres, reason: "END_OF_DAY", appliedPrice: 0, recordedAt: new Date(`${DAY}T21:00:00+01:00`), generateddeliveryId: sale.id } });
      await addTender(actor!, f.station.id, day.id, { method: "CASH", amount: 0 });
      await actOnDay(actor!, day.id, "submit");
      const after = await prisma.ticket.findMany({ where: { stationDayId: day.id } });
      expect(after).toHaveLength(1);
      expect(after[0]).toMatchObject({ status: "RESOLVED", remark: expect.stringContaining("Within tolerance") });
    });
    // The submitted date refuses new shifts.
    const late = await open(f.n1.id, 600);
    expect(late.body.error?.code).toBe("day_frozen");
  });
});
