/**
 * UX-008: the trip page's derived figures, kept out of React so the server
 * renders them once and the maths can be unit tested. Display only: the API
 * re-checks every rule when a change is saved.
 */
import { isCompleteTransportLoadLoss } from "@/lib/fleet/transport-loss";
import {
  computeRemainingInTransport,
  deliveryCommitted,
  deliveryShortfall,
  volumeAccountedOutOfTruck,
} from "@/lib/fleet/transport-volume";
import { resolveShortageParty, type ShortageParty } from "@/lib/fleet/loss-attribution";
import { getLossTypeLabel } from "@/lib/fleet/loss-types";
import { getFeeLegLabel } from "@/lib/fleet/transport-fees";
import type { TransportFeeLeg } from "@/lib/generated/prisma/client";

type Num = number | string | null | undefined;

export type TripDelivery = {
  id?: string;
  createdAt?: string;
  litersDespatched?: Num;
  litersSold?: Num;
  litersReturned?: Num;
  litersReceived?: Num;
  shortageDeducted?: boolean | null;
};

export type TripLossLog = {
  id: string;
  createdAt: string;
  lossType: string;
  comment?: string | null;
  lostQuantity?: Num;
  expensesIncurred?: Num;
};

export type TripLike = {
  status: string;
  litersCarried?: Num;
  ratePerLiter?: Num;
  totalDeduction?: Num;
  netTransportFeePaid?: Num;
  deliveries?: TripDelivery[] | null;
  lossLogs?: TripLossLog[] | null;
  transactions?: { amount?: Num }[] | null;
  order?: {
    pricePerLitre?: Num;
    loadingCostPerLitre?: Num;
    supplierRecord?: { supplierType?: string | null } | null;
  } | null;
};

type Named = { name: string } | null;

export type TripDeliveryRow = TripDelivery & {
  id: string;
  createdAt: string;
  amountPerLiter?: Num;
  transportCostBorneBy?: string | null;
  customer?: Named;
  station?: Named;
};

export type TripTransaction = {
  id: string;
  createdAt: string;
  category: string;
  amount?: Num;
  description?: string | null;
  paymentMethod?: string | null;
  reference?: string | null;
  receiptUrl?: string | null;
  feeLeg?: TransportFeeLeg | null;
  delivery?: { station?: Named; customer?: Named } | null;
};

/** The trip as the page loads it (Prisma row through JSON), only the fields the screen reads. */
export type TripRecord = Omit<TripLike, "deliveries" | "transactions" | "order"> & {
  id: string;
  orderId?: string | null;
  destination?: string | null;
  productType?: string | null;
  comment?: string | null;
  isOneTime?: boolean | null;
  oneTimeTransporterName?: string | null;
  oneTimeTruckPlate?: string | null;
  oneTimeDriverName?: string | null;
  transporter?: { name?: string | null } | null;
  truck?: { plateNumber?: string | null; name?: string | null; truckNumber?: string | null } | null;
  driver?: { firstName?: string | null; lastName?: string | null } | null;
  deliveries?: TripDeliveryRow[] | null;
  transactions?: TripTransaction[] | null;
  order?: {
    id: string;
    reference?: string | null;
    sourceDepot?: string | null;
    supplier?: string | null;
    pricePerLitre?: Num;
    loadingCostPerLitre?: Num;
    supplierRecord?: { supplierType?: string | null } | null;
  } | null;
};

/** Transporter, truck and driver as the header shows them. */
export function tripParties(t: TripRecord) {
  const driverName = t.driver ? `${t.driver.firstName || ""} ${t.driver.lastName || ""}`.trim() : null;
  return {
    transporter: assignedOr(t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name),
    truck: assignedOr(t.isOneTime ? t.oneTimeTruckPlate : t.truck?.plateNumber || t.truck?.name || t.truck?.truckNumber),
    driver: assignedOr(t.isOneTime ? t.oneTimeDriverName : driverName),
    // Empty parts stay empty, as JSX rendered them before.
    subtitle: `${(t.isOneTime ? t.oneTimeTransporterName : t.transporter?.name) ?? ""} • ${(t.isOneTime ? t.oneTimeTruckPlate : t.truck?.plateNumber || t.truck?.name || "No truck") ?? ""} • ${t.productType || "—"}`,
  };
}

const n = (v: Num) => Number(v || 0);
const isPending = (d: TripDelivery) => d.litersReceived === null || d.litersReceived === undefined;
const despatchedOf = (d: TripDelivery) => Number(d.litersDespatched || d.litersSold || 0);
const newestFirst = (a: { createdAt: string }, b: { createdAt: string }) =>
  new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();

/** A name, or "Unassigned" when it is empty or the old "unknown" placeholder. */
export function assignedOr(raw: string | null | undefined): string {
  return raw && raw.toLowerCase() !== "unknown" ? raw : "Unassigned";
}

export function summarizeTransport(transport: TripLike) {
  const deliveries = transport.deliveries || [];
  const lossLogs = transport.lossLogs || [];
  const carriedVolume = Number(transport.litersCarried) || 0;
  const normalized = deliveries.map((d) => ({
    litersDespatched: d.litersDespatched ?? d.litersSold,
    litersReturned: d.litersReturned,
    litersReceived: d.litersReceived,
    shortageDeducted: d.shortageDeducted,
  }));

  const distributedVolume = normalized.reduce((acc, d) => acc + deliveryCommitted(d), 0);
  const deliveredOutOfTruckVolume = normalized.reduce((acc, d) => acc + volumeAccountedOutOfTruck(d), 0);
  const loggedLostVolume = lossLogs.reduce((sum, log) => sum + n(log.lostQuantity), 0);
  const loggedLossExpenses = lossLogs.reduce((sum, log) => sum + n(log.expensesIncurred), 0);
  const effectiveLoadedVolume = Math.max(carriedVolume, distributedVolume);
  const remainingVolume = computeRemainingInTransport({
    litersCarried: carriedVolume,
    deliveries: normalized,
    loggedLost: loggedLostVolume,
  });
  const maxLosableVolume = Math.max(0, effectiveLoadedVolume - loggedLostVolume);
  const ratePerLiter = Number(transport.ratePerLiter) || 0;

  const isCompleteLoadLoss = isCompleteTransportLoadLoss({
    litersCarried: carriedVolume,
    effectiveLoadedVolume,
    distributedVolume,
    loggedLostVolume,
  });
  const primaryLossLog = lossLogs.length > 0 ? [...lossLogs].sort(newestFirst)[0] : null;
  const completeLossFinancialTotal = loggedLostVolume * ratePerLiter + loggedLossExpenses;

  const pendingDeliveryCount = deliveries.filter(isPending).length;
  const isAwaitingReception = pendingDeliveryCount > 0;

  // Drops flagged "do not deduct from driver" are left out of the chargeable shortage.
  const deliveryShortage = normalized.reduce(
    (sum, d) => (d.shortageDeducted === false ? sum : sum + deliveryShortfall(d)),
    0
  );
  // Shortage on confirmed drops plus whatever fuel is still on the truck.
  const trueVariance = deliveryShortage + remainingVolume;
  const hasActualShortage = !isAwaitingReception && trueVariance > 0.001;
  const canFinalize = !["COMPLETED", "CANCELLED", "LOSS"].includes(transport.status);

  const productLossLogs = lossLogs.filter((log) => log.lossType !== "SHORTAGE").sort(newestFirst);
  const loggedIncidentLiters = productLossLogs.reduce((sum, log) => sum + n(log.lostQuantity), 0);
  const loggedIncidentExpenses = productLossLogs.reduce((sum, log) => sum + n(log.expensesIncurred), 0);
  const purchasePricePerLitre = Number(transport.order?.pricePerLitre) || 0;

  const volumeBalances = Math.abs(carriedVolume - loggedLostVolume - deliveredOutOfTruckVolume) < 1;

  const transitShortage = deliveries.reduce((sum, d) => {
    if (isPending(d) || d.shortageDeducted === false) return sum;
    const shortage = Math.max(0, despatchedOf(d) - n(d.litersReturned) - Number(d.litersReceived));
    return shortage > 0.001 ? sum + shortage : sum;
  }, 0);

  const shortageParty: ShortageParty = resolveShortageParty(
    (transport.order?.supplierRecord?.supplierType ?? null) as Parameters<typeof resolveShortageParty>[0]
  );
  const purchaseRate = n(transport.order?.pricePerLitre) + n(transport.order?.loadingCostPerLitre);
  const shortageChargePerLiter = purchaseRate > 0 ? purchaseRate : ratePerLiter;
  const shortageFeeDeduction = transitShortage > 0.001 ? transitShortage * shortageChargePerLiter : 0;
  const deliveryVariance = normalized.reduce((sum, d) => sum + deliveryShortfall(d), 0);

  return {
    carriedVolume,
    distributedVolume,
    deliveredOutOfTruckVolume,
    loggedLostVolume,
    loggedLossExpenses,
    effectiveLoadedVolume,
    remainingVolume,
    maxLosableVolume,
    ratePerLiter,
    isCompleteLoadLoss,
    primaryLossLabel: primaryLossLog ? getLossTypeLabel(primaryLossLog.lossType) : null,
    completeLossFinancialTotal,
    pendingDeliveryCount,
    isAwaitingReception,
    trueVariance,
    hasActualShortage,
    canFinalize,
    canReopen: transport.status === "COMPLETED",
    productLossCount: productLossLogs.length,
    loggedIncidentLiters,
    loggedIncidentExpenses,
    loggedIncidentProductValue: loggedIncidentLiters * purchasePricePerLitre,
    volumeBalances,
    transitShortage,
    shortageParty,
    shortageFeeDeduction,
    deliveryVariance,
    driverTransportFee: effectiveLoadedVolume * ratePerLiter,
    totalDeduction: Number(transport.totalDeduction),
    netTransportFeePaid: Number(transport.netTransportFeePaid),
  };
}

export type TransportSummary = ReturnType<typeof summarizeTransport>;

/** Figures for the reconciliation chart and tiles on the overview tab. */
export function reconciliation(s: TransportSummary) {
  const variance = s.deliveryVariance;
  const deliverableBase = Math.max(0, s.carriedVolume - s.loggedLostVolume);
  return {
    variance,
    variancePercentage: s.carriedVolume > 0 ? (variance / s.carriedVolume) * 100 : 0,
    distributedPercentage: deliverableBase > 0 ? (s.deliveredOutOfTruckVolume / deliverableBase) * 100 : 0,
    slices: [
      { name: "Delivered", value: s.deliveredOutOfTruckVolume, fill: "var(--color-distributed)" },
      ...(s.loggedLostVolume > 0 ? [{ name: "Lost", value: s.loggedLostVolume, fill: "var(--color-shortage)" }] : []),
      { name: "On truck", value: s.remainingVolume, fill: "var(--color-remaining)" },
      ...(variance > 0 ? [{ name: "Shortage", value: variance, fill: "var(--color-shortage)" }] : []),
    ].filter((slice) => slice.value > 0.001),
  };
}

/** Totals row of the distribution table. */
export function distributionTotals(deliveries: TripDelivery[]) {
  let despatched = 0;
  let received = 0;
  let variance = 0;
  for (const d of deliveries) {
    despatched += despatchedOf(d);
    if (!isPending(d)) {
      received += Number(d.litersReceived);
      variance += despatchedOf(d) - Number(d.litersReceived);
    }
  }
  return { despatched, received, variance };
}

/** "Fleet Expense" / "Transport Fee" for the payments tab. */
export function transactionCategoryLabel(category: string): string {
  if (category === "FLEET_EXPENSE") return "Fleet Expense";
  if (category === "TRANSPORT_PAYMENT") return "Transport Fee";
  return category;
}

/** Which leg a transport-fee payment paid ("Depot → Kano"), from its fee leg or the old "[Leg: …]" note. */
export function transactionFeeLegLabel(
  txn: {
    feeLeg?: TransportFeeLeg | null;
    description?: string | null;
    delivery?: { station?: { name: string } | null; customer?: { name: string } | null } | null;
  },
  transport?: { destination?: string | null; order?: { sourceDepot?: string | null; supplier?: string | null } | null } | null
): string {
  if (txn.feeLeg) {
    return getFeeLegLabel(txn.feeLeg, txn.delivery ?? null, {
      destination: transport?.destination,
      sourceDepot: transport?.order?.sourceDepot,
      supplier: transport?.order?.supplier,
    });
  }
  const match = txn.description?.match(/\[Leg: ([^\]]+)\]/);
  return match?.[1] || "—";
}
