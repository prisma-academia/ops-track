import { DomainError } from "@/lib/api/domain-error";
import type { ProductType } from "@/lib/generated/prisma/enums";

/**
 * SEC-008: prices are resolved on the server from PriceControl, never taken
 * from the request body. This is the single read path; PRC-001 adds the
 * propose/approve/schedule write path on top of it.
 */
type PriceDb = {
  priceControl: {
    findFirst(args: {
      where: { tenantId: string; stationId: string; productType: ProductType; effectiveFrom: { lte: Date } };
      orderBy: { effectiveFrom: "desc" };
      select: { pricePerLiter: true; effectiveFrom: true };
    }): Promise<{ pricePerLiter: unknown; effectiveFrom: Date } | null>;
  };
};

export const PRICE_TOLERANCE = 0.005;

export function pricesMatch(a: number, b: number): boolean {
  return Math.abs(a - b) < PRICE_TOLERANCE;
}

export async function findPriceAt(
  db: PriceDb,
  input: { tenantId: string; stationId: string; productType: ProductType; at?: Date },
): Promise<{ pricePerLiter: number; effectiveFrom: Date } | null> {
  const row = await db.priceControl.findFirst({
    where: {
      tenantId: input.tenantId,
      stationId: input.stationId,
      productType: input.productType,
      effectiveFrom: { lte: input.at ?? new Date() },
    },
    orderBy: { effectiveFrom: "desc" },
    select: { pricePerLiter: true, effectiveFrom: true },
  });
  if (!row) return null;
  return { pricePerLiter: Number(row.pricePerLiter), effectiveFrom: row.effectiveFrom };
}

export async function requirePriceAt(
  db: PriceDb,
  input: { tenantId: string; stationId: string; productType: ProductType; at?: Date },
): Promise<number> {
  const found = await findPriceAt(db, input);
  if (!found || !(found.pricePerLiter > 0)) {
    throw new DomainError(
      409,
      "price_control_missing",
      `No selling price is configured for ${input.productType} at this station. Set it in Price Control first.`,
    );
  }
  return found.pricePerLiter;
}
