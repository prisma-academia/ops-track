import { z } from "zod";
import { DomainError } from "@/lib/api/domain-error";
import { volumesFromDip } from "@/lib/station/strapping-service";

/**
 * STN-002: a waybill discharge dip entered in cm. The before and after dips
 * (product cm, and optional water cm) go through the tank's latest strapping
 * chart, water removed, the same way a tank dip does (lib/station/dips.ts).
 * The litres stored are the chart's net litres as observed; the dip's
 * temperature still corrects the receipt to 15 °C in the three-way match (Q24).
 */
const cm = z.coerce.number().min(0).max(2000);
export const DischargeCmFields = {
  beforeDipCm: cm.optional().nullable(),
  beforeWaterCm: cm.optional().nullable(),
  afterDipCm: cm.optional().nullable(),
  afterWaterCm: cm.optional().nullable(),
};

export type DischargeCmInput = {
  beforeLiters?: number | null;
  afterLiters?: number | null;
  beforeDipCm?: number | null;
  beforeWaterCm?: number | null;
  afterDipCm?: number | null;
  afterWaterCm?: number | null;
};

export type DischargeLitres = {
  beforeLiters: number;
  afterLiters: number | null;
  /** What to store on the waybill dip (null when entered in litres). */
  measured: { beforeDipCm: number | null; beforeWaterCm: number | null; afterDipCm: number | null; afterWaterCm: number | null; chartVersion: number | null };
};

/** Litres for a discharge dip entered in litres, in cm, or a mix (each side on its own). */
export async function dischargeLitres(tenantId: string, tank: { id: string; productType: string }, d: DischargeCmInput): Promise<DischargeLitres> {
  let chartVersion: number | null = null;
  const side = async (liters: number | null | undefined, dipCm: number | null | undefined, waterCm: number | null | undefined) => {
    if (dipCm == null) return liters ?? null;
    const v = await volumesFromDip({ tenantId, tankId: tank.id, product: tank.productType, dipCm, waterCm: waterCm ?? null });
    chartVersion = v.chartVersion;
    return v.netLiters;
  };
  const before = await side(d.beforeLiters, d.beforeDipCm, d.beforeWaterCm);
  if (before == null) throw new DomainError(400, "validation_error", "Enter the before-discharge dip in litres or in centimetres.");
  const after = await side(d.afterLiters, d.afterDipCm, d.afterWaterCm);
  return {
    beforeLiters: before,
    afterLiters: after,
    measured: {
      beforeDipCm: d.beforeDipCm ?? null,
      beforeWaterCm: d.beforeDipCm != null ? (d.beforeWaterCm ?? null) : null,
      afterDipCm: d.afterDipCm ?? null,
      afterWaterCm: d.afterDipCm != null ? (d.afterWaterCm ?? null) : null,
      chartVersion,
    },
  };
}
