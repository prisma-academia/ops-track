import type { SupplierType } from "@/lib/generated/prisma/client";
import type { FleetSettings } from "@/lib/fleet/fleet-settings";
import {
  classifyLossLogEconomicImpact,
  resolveShortageParty,
  shortageDeductionPerLiter,
  toNum,
  transporterRecoveryAmountFromLog,
  type LossLogLike,
  type OrderRates,
} from "@/lib/fleet/loss-attribution";
import { getExpectedFeeForLeg } from "@/lib/fleet/transport-fees";
import { PRODUCT_LOSS_TYPES } from "@/lib/fleet/loss-types";

/**
 * FLT-005 (W8): the one settlement formula. Gross fee is the sum of the legs
 * (origin→depot flat fee, litres × rate to the first drop, onward drops);
 * deductions are itemised with their cause; net = gross − deductions and may
 * be negative (the transporter then owes the company). Deductions use the
 * same helpers as `computeTransporterFeeDeduction`, so the totals agree.
 */
export type SettlementLine = { kind: string; label: string; amount: number; litres?: number; basis?: string; refId?: string };
export type SettlementResult = { gross: SettlementLine[]; deductions: SettlementLine[]; feeGross: number; deductionsTotal: number; feeNet: number };

export type SettlementInput = {
  litersCarried: number;
  ratePerLiter: number;
  originToDepotFee: number;
  maintenanceCost: number;
  destination: string;
  deliveries: Array<{
    id: string;
    litersDespatched: unknown;
    litersReceived: unknown;
    litersReturned?: unknown;
    shortageDeducted?: boolean | null;
    transportRate?: unknown;
    transportCost?: unknown;
    amountPerLiter?: unknown;
    label: string;
  }>;
  lossLogs: Array<LossLogLike & { id: string }>;
  supplierType: SupplierType | null | undefined;
  order: OrderRates;
  fleet: FleetSettings;
};

const round = (n: number) => Math.round(n * 100) / 100;
const LOSS_LABEL = Object.fromEntries(PRODUCT_LOSS_TYPES.map((t) => [t.value, t.label])) as Record<string, string>;
const BASIS_LABEL = { LANDED_COST: "landed cost", TRANSPORT_RATE: "transport rate", SELLING_PRICE: "selling price" } as const;

function shortfall(d: SettlementInput["deliveries"][number]) {
  if (d.litersReceived === null || d.litersReceived === undefined) return 0;
  return Math.max(0, Math.max(0, toNum(d.litersDespatched) - toNum(d.litersReturned)) - toNum(d.litersReceived));
}

export function computeSettlement(i: SettlementInput): SettlementResult {
  const trip = {
    id: "trip",
    litersCarried: i.litersCarried,
    ratePerLiter: i.ratePerLiter,
    deliveries: i.deliveries.map((d) => ({ id: d.id, litersDespatched: d.litersDespatched as number, litersReceived: d.litersReceived as number, transportRate: d.transportRate as number, transportCost: d.transportCost as number })),
  };
  const gross: SettlementLine[] = [];
  if (i.originToDepotFee > 0) gross.push({ kind: "origin_fee", label: "Origin → depot (flat fee)", amount: round(i.originToDepotFee) });
  gross.push({ kind: "main_leg", label: `Depot → ${i.destination}`, amount: round(i.litersCarried * i.ratePerLiter), litres: i.litersCarried, basis: `₦${i.ratePerLiter}/L` });
  for (const d of i.deliveries) {
    const fee = getExpectedFeeForLeg(trip, "PRIMARY_TO_SUBSEQUENT", { deliveryId: d.id });
    if (fee > 0) gross.push({ kind: "onward_drop", label: `Onward drop: ${d.label}`, amount: round(fee), refId: d.id });
  }

  const sellingPrice = (() => {
    for (const d of i.deliveries) if (toNum(d.amountPerLiter) > 0) return toNum(d.amountPerLiter);
    return 0;
  })();
  const deductions: SettlementLine[] = [];
  if (i.maintenanceCost > 0) deductions.push({ kind: "maintenance", label: "Maintenance and repairs charged to transporter", amount: round(i.maintenanceCost) });
  if (resolveShortageParty(i.supplierType) === "TRANSPORTER") {
    const perLiter = shortageDeductionPerLiter(i.fleet, i.order, i.ratePerLiter, sellingPrice);
    for (const d of i.deliveries) {
      const litres = d.shortageDeducted === false ? 0 : shortfall(d);
      if (litres > 0 && perLiter > 0) {
        deductions.push({ kind: "shortage", label: `Shortage at ${d.label}`, amount: round(litres * perLiter), litres, basis: `₦${round(perLiter)}/L (${BASIS_LABEL[i.fleet.shortageDeductionBasis]})`, refId: d.id });
      }
    }
  }
  for (const log of i.lossLogs) {
    if (classifyLossLogEconomicImpact(log, i.fleet) !== "TRANSPORTER_RECOVERY") continue;
    const amount = transporterRecoveryAmountFromLog(log, i.order, i.ratePerLiter, sellingPrice, i.fleet);
    if (amount > 0) deductions.push({ kind: "loss", label: `${LOSS_LABEL[log.lossType] ?? log.lossType} in transit`, amount: round(amount), litres: toNum(log.lostQuantity), refId: log.id });
  }

  const feeGross = round(gross.reduce((s, l) => s + l.amount, 0));
  const deductionsTotal = round(deductions.reduce((s, l) => s + l.amount, 0));
  return { gross, deductions, feeGross, deductionsTotal, feeNet: round(feeGross - deductionsTotal) };
}
