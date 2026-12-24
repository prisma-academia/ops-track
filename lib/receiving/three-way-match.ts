import { prisma } from "@/lib/db/client";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { correctTo15, type Correction } from "@/lib/inventory/astm54b";

/**
 * INV-001 (US-5.2): three-way match on a receipt.
 *
 *  - loading ticket: what the depot/supplier says went on the truck (waybill litres loaded),
 *  - waybill: what this station was meant to get (its allocation),
 *  - discharge: what the station's dips show went in (Σ after − before).
 *
 * Shortage = allocation − discharge. The product's transit-loss tolerance (% of
 * the allocation) is allowed; anything beyond it is chargeable and the receipt
 * is DISPUTED. Who bears it follows the supplier type: a DEPOT lifting means
 * the transporter carried the risk; a LOCAL supplier delivered, so the
 * supplier owes the credit. The rule and numbers are snapshotted.
 *
 * Q24 (owner decision 2026-12-24): "correct, then judge". The loading ticket is
 * at 15 °C; a discharge dip with a temperature is corrected to 15 °C with ASTM
 * Table 54B (lib/inventory/astm54b.ts, density from the dip, else the ticket,
 * else the product's typical figure) and the tolerance is applied to the
 * corrected litres. Dips without a temperature are judged as dipped.
 */
export type Attribution = "TRANSPORTER" | "SUPPLIER" | "UNASSIGNED" | "NONE";

export type MatchInput = {
  ticketLitres: number;
  allocatedLitres: number;
  allocatedTotal: number;
  receivedLitres: number;
  tolerancePct: number;
  supplierType: "LOCAL" | "DEPOT" | null;
};

export type MatchResult = {
  status: "RECONCILED" | "DISPUTED";
  shortage: number;
  allowance: number;
  chargeable: number;
  /** Over-delivery (more discharged than allocated). Never charged; flagged for review. */
  overage: number;
  /** Allocations on the waybill don't add up to the loading ticket. */
  ticketGap: number;
  attribution: Attribution;
  reasons: string[];
};

const r2 = (n: number) => Math.round(n * 100) / 100;

export function threeWayMatch(i: MatchInput): MatchResult {
  const shortage = r2(Math.max(0, i.allocatedLitres - i.receivedLitres));
  const overage = r2(Math.max(0, i.receivedLitres - i.allocatedLitres));
  const allowance = r2((i.allocatedLitres * i.tolerancePct) / 100);
  const chargeable = r2(Math.max(0, shortage - allowance));
  const ticketGap = r2(i.ticketLitres - i.allocatedTotal);
  const reasons: string[] = [];
  if (chargeable > 0) reasons.push(`Short ${shortage.toLocaleString("en-NG")} L; ${allowance.toLocaleString("en-NG")} L allowed (${i.tolerancePct}%), ${chargeable.toLocaleString("en-NG")} L chargeable.`);
  if (overage > allowance) reasons.push(`Discharged ${overage.toLocaleString("en-NG")} L more than allocated.`);
  if (Math.abs(ticketGap) > allowance) reasons.push(`The waybill's allocations (${i.allocatedTotal.toLocaleString("en-NG")} L) don't match the loading ticket (${i.ticketLitres.toLocaleString("en-NG")} L).`);
  const attribution: Attribution = chargeable <= 0 ? "NONE" : i.supplierType === "DEPOT" ? "TRANSPORTER" : i.supplierType === "LOCAL" ? "SUPPLIER" : "UNASSIGNED";
  return { status: reasons.length ? "DISPUTED" : "RECONCILED", shortage, allowance, chargeable, overage, ticketGap, attribution, reasons };
}

/** Work out and store the match for a completed receipt. */
export async function matchReceipt(tenantId: string, allocationId: string) {
  const a = await prisma.waybillAllocation.findFirst({
    where: { id: allocationId, tenantId },
    select: {
      id: true,
      litersToDispense: true,
      truckNumberVerified: true,
      driverVerified: true,
      waybillVerified: true,
      sealIntact: true,
      sealNumbers: true,
      arrivalNotes: true,
      waybill: { select: { id: true, number: true, productType: true, litersLoaded: true, density15: true, loadingTemperatureC: true, supplier: true, transportCompany: true, allocations: { where: { status: { not: "CANCELLED" } }, select: { litersToDispense: true } } } },
      dippings: { where: { afterLiters: { not: null } }, select: { beforeLiters: true, afterLiters: true, temperatureC: true, density15: true } },
      delivery: { select: { transport: { select: { transporter: { select: { name: true } }, oneTimeTransporterName: true, order: { select: { supplierRecord: { select: { name: true, supplierType: true } } } } } } } },
    },
  });
  if (!a) return null;
  const policy = await getTenantPolicy(tenantId);
  const product = a.waybill.productType as keyof typeof policy.tolerances.transitLossPct;
  const tolerancePct = policy.tolerances.transitLossPct[product] ?? 0;
  const supplierRecord = a.delivery?.transport?.order?.supplierRecord ?? null;
  const ticketDensity15 = a.waybill.density15 === null ? null : Number(a.waybill.density15);
  const corrections: Correction[] = a.dippings.map((d) =>
    correctTo15({
      observedLitres: Number(d.afterLiters) - Number(d.beforeLiters),
      product,
      temperatureC: d.temperatureC === null ? null : Number(d.temperatureC),
      dipDensity15: d.density15 === null ? null : Number(d.density15),
      ticketDensity15,
    }),
  );
  const observedLitres = Math.round(corrections.reduce((s, c) => s + c.observedLitres, 0) * 100) / 100;
  const input: MatchInput = {
    ticketLitres: Number(a.waybill.litersLoaded),
    allocatedLitres: Number(a.litersToDispense),
    allocatedTotal: a.waybill.allocations.reduce((s, x) => s + Number(x.litersToDispense), 0),
    // Q24: at 15 °C where the dip has a temperature; tolerance is applied after correction.
    receivedLitres: Math.round(corrections.reduce((s, c) => s + c.litres15, 0) * 100) / 100,
    tolerancePct,
    supplierType: supplierRecord?.supplierType ?? null,
  };
  const result = threeWayMatch(input);
  const snapshot = {
    ...input,
    ...result,
    product,
    supplier: supplierRecord?.name ?? a.waybill.supplier ?? null,
    transporter: a.delivery?.transport?.transporter?.name ?? a.delivery?.transport?.oneTimeTransporterName ?? a.waybill.transportCompany ?? null,
    // INV-001 (US-5.1): what the station found on arrival, kept as evidence for the attribution.
    arrival: { truckPlate: a.truckNumberVerified, driver: a.driverVerified, waybillDocument: a.waybillVerified, sealIntact: a.sealIntact, sealNumbers: a.sealNumbers, notes: a.arrivalNotes },
    // Q24: how the discharge was brought to 15 °C (ASTM 54B), per dip.
    temperature: {
      corrected: corrections.some((c) => c.corrected),
      observedLitres,
      litres15: input.receivedLitres,
      loadingTemperatureC: a.waybill.loadingTemperatureC === null ? null : Number(a.waybill.loadingTemperatureC),
      ticketDensity15,
      dips: corrections.map((c) => ({ observedLitres: c.observedLitres, litres15: c.litres15, temperatureC: c.temperatureC, density15: c.density15, densitySource: c.densitySource, vcf: c.vcf, note: c.note })),
      method: "ASTM D1250 Table 54B, to 15 °C",
    },
    rule: "Shortage beyond the product's transit-loss tolerance is chargeable: DEPOT → transporter, LOCAL → supplier.",
  };
  await prisma.waybillAllocation.update({ where: { id: a.id }, data: { matchStatus: result.status, matchSnapshot: snapshot as object, matchedAt: new Date() } });
  return { ...result, snapshot, waybillNumber: a.waybill.number, waybillId: a.waybill.id };
}
