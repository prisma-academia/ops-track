import { describe, expect, it } from "vitest";
import { findPriceAt, pricesMatch, requirePriceAt } from "@/lib/pricing/current-price";

function fakeDb(rows: Array<{ tenantId: string; stationId: string; productType: string; pricePerLiter: number; effectiveFrom: Date }>) {
  return {
    priceControl: {
      findFirst: async ({ where }: { where: { tenantId: string; stationId: string; productType: string; effectiveFrom: { lte: Date } } }) => {
        const hits = rows
          .filter((r) => r.tenantId === where.tenantId && r.stationId === where.stationId && r.productType === where.productType && r.effectiveFrom <= where.effectiveFrom.lte)
          .sort((a, b) => b.effectiveFrom.getTime() - a.effectiveFrom.getTime());
        return hits[0] ?? null;
      },
    },
  };
}

const t0 = new Date("2026-12-01T00:00:00Z");
const t1 = new Date("2026-12-10T00:00:00Z");
const db = fakeDb([
  { tenantId: "a", stationId: "s", productType: "PMS", pricePerLiter: 900, effectiveFrom: t0 },
  { tenantId: "a", stationId: "s", productType: "PMS", pricePerLiter: 950, effectiveFrom: t1 },
  { tenantId: "b", stationId: "s", productType: "PMS", pricePerLiter: 1, effectiveFrom: t0 },
]);

describe("SEC-008 server-side price resolution", () => {
  it("returns the latest effective price at a point in time", async () => {
    expect((await findPriceAt(db as never, { tenantId: "a", stationId: "s", productType: "PMS", at: new Date("2026-12-05") }))?.pricePerLiter).toBe(900);
    expect((await findPriceAt(db as never, { tenantId: "a", stationId: "s", productType: "PMS", at: new Date("2026-12-20") }))?.pricePerLiter).toBe(950);
  });
  it("never reads another tenant's price", async () => {
    expect(await findPriceAt(db as never, { tenantId: "c", stationId: "s", productType: "PMS" })).toBeNull();
  });
  it("fails loudly when no price is configured (no ₦750 fallback)", async () => {
    await expect(requirePriceAt(db as never, { tenantId: "a", stationId: "s", productType: "AGO" })).rejects.toThrow(/No selling price/);
  });
  it("compares prices to the kobo", () => {
    expect(pricesMatch(950, 950.004)).toBe(true);
    expect(pricesMatch(950, 950.01)).toBe(false);
  });
});
