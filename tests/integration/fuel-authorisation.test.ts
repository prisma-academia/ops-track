import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string> } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn(async () => undefined) }));

import { POST as dispense } from "@/app/api/tenant/clients/dispense/route";
import { GET as preview } from "@/app/api/tenant/clients/dispense/preview/route";
import { currentDriverCode, setDriverPin } from "@/lib/commercial/fuel-authorisation";
import { decideFill, dispenseApprovedFill } from "@/lib/commercial/fill-approval";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

async function site(opts: { approval?: "MANAGER_ONLY" | "CLIENT_ADMIN_ALWAYS" | "OVER_THRESHOLD_ONLY"; threshold?: number; clientDaily?: number } = {}) {
  const t = await makeTenant("Pump Fuels");
  return runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Zaria Road" } });
    await prisma.priceControl.create({ data: { tenantId: t.id, stationId: station.id, productType: "AGO", pricePerLiter: 1200, effectiveFrom: new Date(Date.now() - 60_000) } });
    const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
    const client = await prisma.client.create({
      data: {
        tenantId: t.id, email: `${uniq("c")}@example.com`, companyName: "Kano Logistics", billingModel: "POSTPAID", creditLimit: 5_000_000,
        approvalRequirement: opts.approval ?? "MANAGER_ONLY", approvalThresholdLiters: opts.threshold ?? null, dailyMaxLiters: opts.clientDaily ?? null,
      },
    });
    await prisma.clientStationAccess.create({ data: { tenantId: t.id, clientId: client.id, stationId: station.id } as never });
    const truck = await prisma.clientVehicle.create({ data: { tenantId: t.id, clientId: client.id, plateNumber: uniq("KAN-"), fuelType: "AGO", tankCapacity: 400, dailyLimitLiters: 300 } });
    const truck2 = await prisma.clientVehicle.create({ data: { tenantId: t.id, clientId: client.id, plateNumber: uniq("KAN-"), fuelType: "AGO", tankCapacity: 400 } });
    const driver = await prisma.clientDriver.create({ data: { tenantId: t.id, clientId: client.id, fullName: "Sani Musa", phone: "08000000000" } });
    actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set() };
    return { t, station, client, truck, truck2, driver };
  });
}

const post = (body: object) => dispense(new Request("http://opstrack.test/api/tenant/clients/dispense", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const errCode = async (r: Response) => ((await r.json()) as { error: { code: string } | null }).error?.code;

describe("COM-002 fuel authorisation", () => {
  it("server price, daily limits, a stale price refused, and the PIN with lockout", async () => {
    const s = await site({ clientDaily: 350 });
    await runWithContext({ mode: "tenant-admin", tenantId: s.t.id }, async () => {
      const base = { stationId: s.station.id, clientId: s.client.id, vehicleId: s.truck.id, driverId: s.driver.id, productType: "AGO" };
      // The screen's price must match the server's.
      expect(await errCode(await post({ ...base, liters: 100, pricePerLiter: 1100 }))).toBe("price_changed");

      const r1 = await post({ ...base, liters: 120, pricePerLiter: 1200 });
      expect(r1.status).toBe(200);
      expect((await r1.json()).data).toMatchObject({ status: "DISPENSED", newBalance: 144000 });
      // Vehicle: 300 L/day, 120 used → 200 more is too much.
      expect(await errCode(await post({ ...base, liters: 200 }))).toBe("daily_limit_exceeded");

      const p = await (await preview(new Request(`http://opstrack.test/x?${new URLSearchParams({ ...base, liters: "50" })}`))).json();
      expect(p.data).toMatchObject({ pricePerLiter: 1200, remainingToday: { vehicle: 180, client: 230 }, maxLitres: 180, driverMustAuthenticate: false, needsApproval: false });
      // Client cap (350 L across vehicles): the second truck can take 230, not 240.
      expect(await errCode(await post({ ...base, vehicleId: s.truck2.id, liters: 240 }))).toBe("daily_limit_exceeded");

      await setDriverPin(s.driver.id, "4826");
      expect(await errCode(await post({ ...base, liters: 10 }))).toBe("driver_auth_required");
      for (let i = 0; i < 5; i++) expect(await errCode(await post({ ...base, liters: 10, driverPin: "1111" }))).toBe("driver_auth_failed");
      expect(await errCode(await post({ ...base, liters: 10, driverPin: "4826" }))).toBe("driver_locked");
      await prisma.clientDriver.update({ where: { id: s.driver.id }, data: { pinLockedUntil: null } });
      const ok = await post({ ...base, liters: 10, driverPin: "4826" });
      expect(ok.status).toBe(200);
      expect((await prisma.clientFuelOrder.findFirstOrThrow({ where: { clientId: s.client.id }, orderBy: { createdAt: "desc" } })).authMethod).toBe("PIN");
    });
  });

  it("a rotating code works once", async () => {
    const s = await site();
    await runWithContext({ mode: "tenant-admin", tenantId: s.t.id }, async () => {
      const base = { stationId: s.station.id, clientId: s.client.id, vehicleId: s.truck.id, driverId: s.driver.id, productType: "AGO", liters: 20 };
      const { code } = await currentDriverCode(s.driver.id);
      expect(await errCode(await post(base))).toBe("driver_auth_required");
      expect((await post({ ...base, driverCode: code })).status).toBe(200);
      expect(await errCode(await post({ ...base, driverCode: code }))).toBe("driver_auth_failed");
    });
  });

  it("over the threshold waits for the client admin; money moves only when pumped", async () => {
    const s = await site({ approval: "OVER_THRESHOLD_ONLY", threshold: 100 });
    await runWithContext({ mode: "tenant-admin", tenantId: s.t.id }, async () => {
      const base = { stationId: s.station.id, clientId: s.client.id, vehicleId: s.truck.id, driverId: s.driver.id, productType: "AGO" };
      expect((await (await post({ ...base, liters: 80 })).json()).data.status).toBe("DISPENSED");
      const r = await post({ ...base, liters: 150 });
      expect(r.status).toBe(202);
      const orderId = (await r.json()).data.order.id as string;
      const debt = async () => Number((await prisma.client.findUniqueOrThrow({ where: { id: s.client.id } })).outstandingDebt);
      expect(await debt()).toBe(96000);
      // Pending litres count against today's limit (80 + 150 of 300).
      expect(await errCode(await post({ ...base, liters: 80 }))).toBe("daily_limit_exceeded");
      // Can't pump before approval.
      await expect(dispenseApprovedFill({ tenantId: s.t.id, orderId, actorId: actor!.userId })).rejects.toMatchObject({ code: "invalid_transition" });
      // Only this client can decide.
      await expect(decideFill({ tenantId: s.t.id, clientId: "someone-else", orderId, approve: true })).rejects.toMatchObject({ code: "not_found" });
      await decideFill({ tenantId: s.t.id, clientId: s.client.id, orderId, approve: true });
      const done = await dispenseApprovedFill({ tenantId: s.t.id, orderId, actorId: actor!.userId });
      expect(done).toMatchObject({ status: "DISPENSED", balanceAfter: 276000 });
      await expect(dispenseApprovedFill({ tenantId: s.t.id, orderId, actorId: actor!.userId })).rejects.toMatchObject({ code: "invalid_transition" });
      const log = await prisma.stateTransition.findMany({ where: { aggregateId: orderId }, orderBy: { createdAt: "asc" }, select: { action: true } });
      expect(log.map((l) => l.action)).toEqual(["approve", "dispense"]);
    });
  });
});
