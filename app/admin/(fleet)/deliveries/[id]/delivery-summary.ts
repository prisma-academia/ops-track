/**
 * UX-008: the delivery page's derived figures, kept out of React so the server
 * works them out once and tests can pin them. Display only: the API re-checks
 * every rule when a change is saved.
 */
import { formatDestination, formatTruckLabel } from "@/lib/utils";
import { resolveShortageParty, type ShortageParty } from "@/lib/fleet/loss-attribution";
import type { FleetPnlTableRow } from "@/app/admin/(fleet)/fleet-pnl-report/fleet-pnl-columns";
import type { SupplierType } from "@/lib/generated/prisma/client";
import type { Tone } from "@/components/ds";

type Num = number | string | null | undefined;
type Named = { id?: string; name: string; code?: string | null } | null;

/** The delivery as the page loads it (Prisma row through JSON), only the fields the screen reads. */
export type DeliveryRecord = {
  id: string;
  status: string;
  createdAt: string;
  stationId?: string | null;
  litersDespatched?: Num;
  litersReceived?: Num;
  litersReturned?: Num;
  amountPerLiter?: Num;
  totalExpectedAmount?: Num;
  paymentReceived?: Num;
  transportRate?: Num;
  shortageDeducted?: boolean | null;
  transportCostBorneBy?: string | null;
  customer?: Named;
  station?: Named;
  organization?: Named;
  transactions?: { id: string; createdAt: string; paymentMethod?: string | null; description?: string | null; reference?: string | null; amount: Num }[] | null;
  transport?: {
    status?: string | null;
    destination?: string | null;
    productType?: string | null;
    litersCarried?: Num;
    ratePerLiter?: Num;
    isOneTime?: boolean | null;
    oneTimeTransporterName?: string | null;
    oneTimeTruckPlate?: string | null;
    oneTimeDriverName?: string | null;
    transporter?: { name?: string | null } | null;
    truck?: { name?: string | null; plateNumber?: string | null; truckNumber?: string | null } | null;
    driver?: { firstName?: string | null; lastName?: string | null; phone?: string | null } | null;
    order?: { pricePerLitre?: Num; loadingCostPerLitre?: Num; productType?: string | null; sourceDepot?: string | null } | null;
    lossLogs?: { lostQuantity?: Num }[] | null;
    deliveries?: { id: string; litersDespatched?: Num; litersReturned?: Num }[] | null;
  } | null;
};

const twoDp = { minimumFractionDigits: 2, maximumFractionDigits: 2 };

/** "1,234.50", or "—" when there is no figure. */
export function fmtQtyLocal(n: number | null) {
  if (n === null || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-NG", twoDp);
}

export function fmtMoneyLocal(n: number | null) {
  if (n === null || Number.isNaN(n)) return "—";
  return `₦${n.toLocaleString("en-NG", twoDp)}`;
}

/** Same as the P&L report's quantity format (up to 2 decimals), usable on the server. */
export function fmtQty(n: number | null) {
  if (n === null || Number.isNaN(n)) return "—";
  return n.toLocaleString("en-NG", { maximumFractionDigits: 2 });
}

const PLACEHOLDER_NAMES = new Set([
  "unknown", "unknown driver", "unknown recipient", "n/a", "null", "—", "-", "unassigned", "unassigned truck", "unassigned driver",
]);

/** True for an empty name or a placeholder an old import left behind. */
export function isPlaceholderName(val?: string | null): boolean {
  if (!val) return true;
  const v = val.trim().toLowerCase();
  return !v || PLACEHOLDER_NAMES.has(v);
}

const real = (v?: string | null) => (isPlaceholderName(v) ? null : v!.trim());

/** Payment status as the header badge shows it. */
export function paymentStatusBadge(status: string): { tone: Tone; label: string } {
  if (status === "CLEARED") return { tone: "success", label: "Cleared" };
  if (status === "PART_PAID") return { tone: "warning", label: "Partial payment" };
  return { tone: "danger", label: "Unpaid" };
}

export function summarizeDelivery(
  delivery: DeliveryRecord,
  pnlBreakdownRow: FleetPnlTableRow | null | undefined,
  supplierType: SupplierType | null | undefined
) {
  const t = delivery.transport;
  const shortageParty: ShortageParty = resolveShortageParty(supplierType);
  const totalExpected = Number(delivery.totalExpectedAmount);
  const paymentReceived = Number(delivery.paymentReceived);

  const carried = Number(t?.litersCarried || 0);
  const litersReturned = Number(delivery.litersReturned || 0);
  const loggedLosses = (t?.lossLogs || []).reduce((sum, l) => sum + Number(l.lostQuantity || 0), 0);
  const otherDistributed = (t?.deliveries || [])
    .filter((d) => d.id !== delivery.id)
    .reduce((sum, d) => sum + Math.max(0, Number(d.litersDespatched || 0) - Number(d.litersReturned || 0)), 0);

  const litersDespatched = Number(delivery.litersDespatched || 0);
  const litersReceived = delivery.litersReceived !== null && delivery.litersReceived !== undefined ? Number(delivery.litersReceived) : null;
  const unreceived = litersReceived !== null ? Math.max(0, litersDespatched - litersReceived) : 0;
  const effectiveShortage = Math.max(0, unreceived - litersReturned);
  const amountPerLiter = Number(delivery.amountPerLiter || 0);
  const purchaseRate = Number(t?.order?.pricePerLitre || 0) + Number(t?.order?.loadingCostPerLitre || 0);
  const shortageChargeRate =
    purchaseRate > 0 ? purchaseRate : shortageParty === "TRANSPORTER" ? Number(t?.ratePerLiter || 0) : amountPerLiter;

  const productType = t?.productType || t?.order?.productType || "PMS";
  const recipientName = delivery.customer?.name || delivery.station?.name || delivery.organization?.name || "Client / Recipient";

  const rawTransporter =
    t?.transporter?.name?.trim() ||
    t?.oneTimeTransporterName?.trim() ||
    (pnlBreakdownRow?.orderReference && pnlBreakdownRow.orderReference !== recipientName ? pnlBreakdownRow.orderReference : null);
  const transporterName = real(rawTransporter) ?? "—";

  const formattedTruck = t ? formatTruckLabel(t) : null;
  const truckPlate =
    (formattedTruck && formattedTruck !== "Unassigned Truck" && !isPlaceholderName(formattedTruck) ? formattedTruck : null) ||
    real(t?.truck?.plateNumber) ||
    real(t?.truck?.name) ||
    real(t?.oneTimeTruckPlate) ||
    real(pnlBreakdownRow?.truckLabels?.[0]) ||
    (transporterName !== "—" ? `Truck (${transporterName})` : "Unassigned Truck");

  const driverFullName = t?.driver ? [t.driver.firstName, t.driver.lastName].filter(Boolean).join(" ").trim() : null;
  const driverName = real(driverFullName) || real(t?.oneTimeDriverName) || real(t?.driver?.phone) || "Unassigned Driver";

  const deliveryTransportRateValue = Number(delivery.transportRate);

  return {
    shortageParty,
    isReceived: delivery.litersReceived !== null,
    isTransportFinalized: t?.status === "COMPLETED" || t?.status === "CANCELLED",
    totalExpected,
    paymentReceived,
    outstanding: Math.max(0, totalExpected - paymentReceived),
    carried,
    maxAvailableVolume: carried > 0 ? Math.max(0, carried - otherDistributed - loggedLosses) : null,
    litersDespatched,
    litersReceived,
    litersReturned,
    shortageDeducted: delivery.shortageDeducted ?? true,
    effectiveShortage,
    hasShortage: effectiveShortage > 0,
    variance: litersReceived !== null ? litersDespatched - litersReceived : null,
    amountPerLiter,
    orderPurchasePricePerLitre: Number(t?.order?.pricePerLitre || 0),
    purchaseRate,
    shortageChargeRate,
    totalDeductionAmount: effectiveShortage > 0 ? effectiveShortage * shortageChargeRate : 0,
    shortageChargeLabel:
      shortageParty === "SUPPLIER" ? "Deducted from the supplier amount" : shortageParty === "TRANSPORTER" ? "Deducted from the transporter" : "Shortage",
    productType,
    volumeUnit: productType === "LPG" ? "KG" : "L",
    recipientName,
    transporterName,
    truckPlate,
    driverName,
    depotName: t?.order?.sourceDepot || pnlBreakdownRow?.depot || "Depot",
    primaryDestination: formatDestination(t?.destination),
    depotToPrimaryRate: Number(t?.ratePerLiter || 0),
    deliveryTransportRate: Number.isFinite(deliveryTransportRateValue) && deliveryTransportRateValue > 0 ? deliveryTransportRateValue : null,
  };
}

export type DeliverySummary = ReturnType<typeof summarizeDelivery>;

export type StatIcon = "droplets" | "receipt" | "trendingDown" | "trendingUp" | "rotate" | "wallet";
export type StatCard = { title: string; value: string; fullValue: string; icon: StatIcon; valueColor: string; iconColor: string };

const money = (n: number | null) => fmtMoneyLocal(n);

/** The tiles across the top: volumes before a P&L exists, then volume, revenue, cost and profit. */
export function deliveryStatCards(s: DeliverySummary, pnl: FleetPnlTableRow | null | undefined): StatCard[] {
  const u = s.volumeUnit;
  const pendingTone = s.litersReceived === null ? "text-amber-600" : "text-foreground";
  const pendingIcon = s.litersReceived === null ? "text-amber-600" : "text-slate-600";
  if (pnl) {
    const profit = pnl.pnl >= 0;
    return [
      {
        title: "Volume",
        value: s.litersReceived !== null ? `${fmtQtyLocal(s.litersReceived)} ${u}` : `${fmtQtyLocal(s.litersDespatched)} ${u}`,
        fullValue:
          s.litersReceived !== null
            ? `Received ${fmtQtyLocal(s.litersReceived)} ${u} of ${fmtQtyLocal(s.litersDespatched)} ${u} despatched`
            : `${fmtQtyLocal(s.litersDespatched)} ${u} despatched`,
        icon: "droplets",
        valueColor: pendingTone,
        iconColor: pendingIcon,
      },
      { title: "Sales Revenue", value: money(pnl.amountSoldRev), fullValue: money(pnl.amountSoldRev), icon: "receipt", valueColor: "text-indigo-600", iconColor: "text-indigo-600" },
      { title: "Total Cost", value: money(pnl.totalCost), fullValue: money(pnl.totalCost), icon: "wallet", valueColor: "text-foreground", iconColor: "text-slate-600" },
      {
        title: "Profit & Loss",
        value: money(pnl.pnl),
        fullValue: money(pnl.pnl),
        icon: profit ? "trendingUp" : "trendingDown",
        valueColor: profit ? "text-emerald-600" : "text-rose-600",
        iconColor: profit ? "text-emerald-600" : "text-rose-600",
      },
    ];
  }
  const shortageNote = !s.shortageDeducted ? " (charge waived)" : s.shortageParty === "SUPPLIER" ? " — supplier bill uses litres received" : "";
  return [
    { title: "Despatched", value: `${fmtQtyLocal(s.litersDespatched)} ${u}`, fullValue: `${fmtQtyLocal(s.litersDespatched)} ${u}`, icon: "droplets", valueColor: "text-foreground", iconColor: "text-slate-600" },
    {
      title: "Received",
      value: s.litersReceived === null ? "Pending" : `${fmtQtyLocal(s.litersReceived)} ${u}`,
      fullValue: s.litersReceived === null ? "Not yet confirmed" : `${fmtQtyLocal(s.litersReceived)} ${u}`,
      icon: "droplets",
      valueColor: pendingTone,
      iconColor: pendingIcon,
    },
    {
      title: s.hasShortage ? "Shortage" : "Price / Litre",
      value: s.hasShortage ? `${fmtQtyLocal(s.effectiveShortage)} ${u}` : money(s.amountPerLiter),
      fullValue: s.hasShortage
        ? `${s.shortageChargeLabel}: ${fmtQtyLocal(s.effectiveShortage)} ${u} × ${money(s.shortageChargeRate)}/${u} = ${money(s.totalDeductionAmount)}${shortageNote}`
        : `${money(s.amountPerLiter)} per ${u.toLowerCase()}`,
      icon: s.hasShortage ? "trendingDown" : "receipt",
      valueColor: s.hasShortage ? "text-rose-600" : "text-foreground",
      iconColor: s.hasShortage ? "text-rose-600" : "text-slate-600",
    },
    ...(s.litersReturned > 0
      ? [{
          title: "In Truck Tank",
          value: `${fmtQtyLocal(s.litersReturned)} ${u}`,
          fullValue: `${fmtQtyLocal(s.litersReturned)} ${u} returned to truck tank (available for reassignment)`,
          icon: "rotate" as const,
          valueColor: "text-blue-600",
          iconColor: "text-blue-600",
        }]
      : []),
  ];
}

export type EditShortageMode = "PENDING" | "CONFIRM_SHORTAGE" | "SHORTAGE_WAIVE";

export type DeliveryEditInput = {
  litersDespatched: string;
  stationId: string;
  litersReceived: string;
  amountPerLiter: string;
  shortageMode: EditShortageMode;
};

/** Litres short in the edit form, or null when nothing is short (or nothing is typed yet). */
export function editVariance(input: Pick<DeliveryEditInput, "litersDespatched" | "litersReceived">, savedDespatched: Num): number | null {
  const despatched = Number(input.litersDespatched) || Number(savedDespatched) || 0;
  const received = input.litersReceived.trim() !== "" ? Number(input.litersReceived) : null;
  if (received === null || Number.isNaN(received)) return null;
  const diff = despatched - received;
  return diff > 0 ? diff : null;
}

/** The PATCH body for "Update Delivery Details", or the first reason it cannot be sent. */
export function buildDeliveryEdit(
  input: DeliveryEditInput,
  delivery: Pick<DeliveryRecord, "stationId" | "station" | "litersDespatched">,
  s: Pick<DeliverySummary, "isTransportFinalized" | "isReceived" | "maxAvailableVolume" | "volumeUnit" | "shortageParty">
): { error: string } | { payload: Record<string, unknown> } {
  if (s.isTransportFinalized) {
    return { error: "Cannot edit sales delivery because the transport is finalized and marked as completed." };
  }
  const payload: Record<string, unknown> = {};
  if (input.amountPerLiter) payload.amountPerLiter = Number(input.amountPerLiter);

  if (!s.isReceived) {
    if (input.litersDespatched) {
      const despatched = Number(input.litersDespatched);
      if (s.maxAvailableVolume !== null && despatched > s.maxAvailableVolume) {
        return { error: `Dispatch volume exceeds transport's available quantity (${fmtQtyLocal(s.maxAvailableVolume)} ${s.volumeUnit}).` };
      }
      payload.litersDespatched = despatched;
    }
    if (input.stationId && input.stationId !== delivery.stationId) payload.stationId = input.stationId;
  }

  // Received litres are only typed here for client drops; stations confirm through the waybill.
  if (!delivery.station && input.litersReceived) {
    const received = Number(input.litersReceived);
    payload.litersReceived = received;
    payload.litersReturned = 0;
    const despatched = (payload.litersDespatched as number | undefined) ?? Number(delivery.litersDespatched);
    if (received < despatched) {
      payload.shortageDeducted = input.shortageMode === "CONFIRM_SHORTAGE";
      if (input.shortageMode === "CONFIRM_SHORTAGE" && s.shortageParty === "UNCONFIGURED") {
        return { error: "Set the supplier type (Local or Depot) before confirming a deductible shortage." };
      }
    } else {
      payload.shortageDeducted = true;
    }
  }
  return { payload };
}

/** The selling-price-only PATCH, or the reason it cannot be sent. */
export function sellingPriceError(amount: string, isTransportFinalized: boolean): string | null {
  if (isTransportFinalized) return "Reopen the transport from the trip page before correcting the selling price.";
  const price = Number(amount);
  if (!amount || Number.isNaN(price) || price <= 0) return "Enter a selling price greater than zero.";
  return null;
}
