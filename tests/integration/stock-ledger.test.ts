import { describe, expect, it } from "vitest";
import { StockMovementService, bookStock } from "@/lib/inventory/stock-movement-service";
import { tankBookDrift } from "@/lib/integrity/checks";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

describe("DM-005 stock ledger", () => {
  it("keeps book stock equal to the sum of book-affecting movements, and flags drift", async () => {
    const t = await makeTenant("Ledger Fuels");
    const tank = await asPlatform(async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Ledger" } });
      return prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33_000 } });
    });
    const base = { tenantId: t.id, stationId: tank.stationId, tankId: tank.id, productType: "PMS" as const };
    const level = async () => Number((await prisma.tank.findUniqueOrThrow({ where: { id: tank.id } })).currentLiters);
    const book = async () => Number(await bookStock(prisma as never, tank.id));

    await asPlatform(async () => {
      await prisma.$transaction(async (tx) => {
        await StockMovementService.recordOpeningBalance(tx as never, { ...base, quantity: 10_000 });
        // A sale is recorded for the record only: dips set the level.
        await StockMovementService.recordRetailSale(tx as never, { ...base, quantity: 1_500 });
      });
      expect(await level()).toBe(10_000);
      expect(await book()).toBe(10_000);

      await prisma.$transaction((tx) => StockMovementService.setTankLevel(tx as never, { tankId: tank.id, target: 8_000, referenceType: "Dipping" }));
      expect(await level()).toBe(8_000);
      // Setting the same level again appends nothing.
      expect(await prisma.$transaction((tx) => StockMovementService.setTankLevel(tx as never, { tankId: tank.id, target: 8_000, referenceType: "Dipping" }))).toBeNull();

      // A loss bigger than the stock is clamped; the row stores what was applied.
      const loss = await prisma.$transaction((tx) => StockMovementService.recordLoss(tx as never, { ...base, quantity: 9_000 }));
      expect(Number(loss.quantity)).toBe(-8_000);
      expect(loss.notes).toMatch(/Requested -9000 L; applied -8000 L/);
      await prisma.$transaction((tx) => StockMovementService.recordDeliveryDrop(tx as never, { ...base, quantity: 5_000 }));
      expect(await level()).toBe(5_000);
      expect(await book()).toBe(5_000);

      const drift = async () => (await tankBookDrift.run({ tenantIds: [t.id], now: new Date() })).filter((f) => f.subjectId === tank.id);
      expect(await drift()).toEqual([]);
      // Something writing the tank directly shows up as drift.
      await prisma.tank.update({ where: { id: tank.id }, data: { currentLiters: 4_000 } });
      expect((await drift())[0]?.detail).toMatchObject({ currentLiters: 4_000, ledger: 5_000 });
    });
  });
});
