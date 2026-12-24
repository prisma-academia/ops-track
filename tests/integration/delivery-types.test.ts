import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as createDelivery } from "@/app/api/tenant/fleet/deliveries/route";
import { tripVolumeUnaccounted } from "@/lib/integrity/checks";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const post = (body: unknown) =>
  createDelivery(new Request("http://haul.opstrack.test/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

describe("FLT-004 delivery types and trip volume", () => {
  it("marks drops to your own stations as transfers and refuses impossible volumes", async () => {
    const t = await makeTenant("Types Haulage");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      actor = { kind: "tenant", tenantId: t.id, userId: owner.id, isOwner: true, permissions: new Set(), activeModules: ["FLEET"], organizationId: null };
      const own = await prisma.organization.create({ data: { tenantId: t.id, name: "Own stations", slug: uniq("o"), type: "INTERNAL" } });
      const client = await prisma.organization.create({ data: { tenantId: t.id, name: "Client Co", slug: uniq("o"), type: "EXTERNAL" } });
      const ownStation = await prisma.station.create({ data: { tenantId: t.id, organizationId: own.id, name: "Kano 1", code: uniq("S") } });
      const clientStation = await prisma.station.create({ data: { tenantId: t.id, organizationId: client.id, name: "Client Kaduna", code: uniq("S") } });
      const trip = await prisma.transport.create({ data: { tenantId: t.id, destination: "Kano", ratePerLiter: 5, litersCarried: 66_000, productType: "PMS" } });
      const base = { recipientType: "STATION", transportCostBorneBy: "COMPANY", transportId: trip.id, amountPerLiter: 820 };

      const a = await post({ ...base, stationId: ownStation.id, litersDespatched: 33_000 });
      expect(a.status).toBe(200);
      const b = await post({ ...base, stationId: clientStation.id, litersDespatched: 20_000 });
      expect(b.status).toBe(200);
      const rows = await prisma.delivery.findMany({ where: { transportId: trip.id }, select: { stationId: true, deliveryType: true, isTransfer: true } });
      expect(rows.find((r) => r.stationId === ownStation.id)).toMatchObject({ deliveryType: "STATION_RECEIPT", isTransfer: true });
      expect(rows.find((r) => r.stationId === clientStation.id)).toMatchObject({ deliveryType: "STATION_RECEIPT", isTransfer: false });

      const bad = await post({ ...base, stationId: clientStation.id, litersDespatched: 5_000, litersReceived: 6_000 });
      expect(bad.status).toBe(400);
    });
  });

  it("flags a finished trip whose litres aren't all dropped, returned or logged lost", async () => {
    const t = await makeTenant("Volume Haulage");
    const { short, balanced } = await asPlatform(async () => {
      const trip = (litersCarried: number) => prisma.transport.create({ data: { tenantId: t.id, destination: "Kano", ratePerLiter: 5, litersCarried, status: "COMPLETED" } });
      const short = await trip(33_000);
      const balanced = await trip(33_000);
      await prisma.delivery.createMany({
        data: [
          { tenantId: t.id, transportId: short.id, litersDespatched: 30_000, amountPerLiter: 800 },
          { tenantId: t.id, transportId: balanced.id, litersDespatched: 32_500, litersReturned: 300, amountPerLiter: 800 },
        ],
      });
      await prisma.transportLossLog.createMany({
        data: [
          { tenantId: t.id, transportId: short.id, lossType: "LEAKAGE", lostQuantity: 1_000, expensesIncurred: 0 },
          { tenantId: t.id, transportId: balanced.id, lossType: "LEAKAGE", lostQuantity: 780, expensesIncurred: 0 },
        ],
      });
      return { short, balanced };
    });
    const found = await asPlatform(() => tripVolumeUnaccounted.run({ now: new Date() } as never));
    const mine = found.filter((f) => f.subjectId === short.id || f.subjectId === balanced.id);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ subjectId: short.id, detail: { unaccounted: 2_000 } });
  });
});
