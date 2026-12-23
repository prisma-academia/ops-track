/**
 * UX-008: the rules behind "Finalize transport" and "Log product loss", as
 * plain functions so the server can work them out and tests can pin them.
 */
import type { TransportSummary } from "./transport-summary";

const L = (v: number) => v.toLocaleString();

/** Who carries a transit shortage, in words; null when nothing is chargeable. */
export function shortageChargeText(s: TransportSummary): string | null {
  if (s.transitShortage <= 0.001) return null;
  const litres = L(s.transitShortage);
  const naira = L(s.shortageFeeDeduction);
  if (s.shortageParty === "SUPPLIER") {
    return `${litres} L is deducted from the supplier amount (local supplier): ₦${naira}. The supplier bill uses the litres received. The transporter fee is not reduced.`;
  }
  if (s.shortageParty === "TRANSPORTER") {
    return `${litres} L is deducted from the transporter (depot supplier): ₦${naira}.`;
  }
  return `Set the supplier type (Local or Depot) before this ${litres} L shortage can be deducted.`;
}

export type FinalizeStatCard = { key: string; title: string; value: string; tooltip: string; subtitle: string; dotColor: string };
export type FinalizeCheck = { id: string; label: string; detail: string; pass: boolean };

export function finalizeStatCards(s: TransportSummary): FinalizeStatCard[] {
  const shortageSubtitle =
    s.transitShortage > 0.001
      ? s.shortageParty === "SUPPLIER"
        ? `₦${L(s.shortageFeeDeduction)} from the supplier amount`
        : s.shortageParty === "TRANSPORTER"
          ? `₦${L(s.shortageFeeDeduction)} from the transporter`
          : "Supplier type not set"
      : s.deliveryVariance > 0.001
        ? `${L(s.deliveryVariance)} L delivery variance (not deducted)`
        : "No chargeable shortfall";
  return [
    {
      key: "remaining",
      title: "Remaining",
      value: `${L(s.remainingVolume)} L`,
      tooltip: `${L(s.remainingVolume)} L on truck`,
      subtitle: s.remainingVolume > 0.001 ? "Must be zero to close" : "Tank empty",
      dotColor: "bg-amber-500",
    },
    {
      key: "shortage",
      title: "Shortage",
      value: `${L(s.transitShortage)} L`,
      tooltip: `${L(s.transitShortage)} L chargeable shortfall`,
      subtitle: shortageSubtitle,
      dotColor: "bg-yellow-500",
    },
    {
      key: "loss",
      title: "Loss",
      value: `${L(s.loggedIncidentLiters)} L`,
      tooltip: `${L(s.loggedIncidentLiters)} L product loss logged`,
      subtitle:
        s.loggedIncidentLiters > 0
          ? `₦${L(s.loggedIncidentProductValue + s.loggedIncidentExpenses)} impact`
          : "No product-loss incidents",
      dotColor: "bg-red-500",
    },
  ];
}

export function finalizeChecks(s: TransportSummary): FinalizeCheck[] {
  return [
    {
      id: "reception",
      label: "All deliveries confirmed",
      detail: s.isAwaitingReception
        ? `${s.pendingDeliveryCount} destination(s) still awaiting reception — confirm received volumes first.`
        : "Every drop has a logged received quantity.",
      pass: !s.isAwaitingReception,
    },
    {
      id: "truck",
      label: "No fuel left on truck",
      detail:
        s.remainingVolume > 0.001
          ? `${L(s.remainingVolume)} L is still on the truck. Deliver it, re-assign it, or log product loss on the trip before closing.`
          : "Tank is empty — all loaded volume is delivered or logged as loss.",
      pass: s.remainingVolume <= 0.001,
    },
    {
      id: "balance",
      label: "Load reconciles",
      detail: `Loaded ${L(s.carriedVolume)} L = ${L(s.deliveredOutOfTruckVolume)} L off the truck (received and shortage) + ${L(s.loggedLostVolume)} L logged loss.`,
      pass: s.volumeBalances,
    },
    {
      id: "incidents",
      label: "Loss incidents",
      detail:
        s.productLossCount > 0
          ? `${s.productLossCount} product-loss record(s) · ${L(s.loggedIncidentLiters)} L · ₦${L(s.loggedIncidentExpenses)} expenses`
          : s.loggedLostVolume > 0
            ? `${L(s.loggedLostVolume)} L recorded as loss on this trip.`
            : "No separate product-loss log — use Product Loss on the trip if litres were lost.",
      pass: true,
    },
  ];
}

/** The question asked before the trip is closed. */
export function finalizeConfirmMessage(s: TransportSummary): string {
  if (s.isCompleteLoadLoss) {
    return "Close this trip as a complete loss? You can reopen a completed trip later to correct selling prices, then finalize again.";
  }
  const charge = shortageChargeText(s);
  return charge
    ? `${charge} Mark this transport as completed? You can reopen the trip afterward if corrections are needed.`
    : "Mark this transport as completed? You can reopen the trip later to correct selling prices, then finalize again.";
}

/** Everything the finalize dialog shows, as plain data for the client island. */
export function finalizeView(s: TransportSummary) {
  const checks = finalizeChecks(s);
  return {
    isCompleteLoadLoss: s.isCompleteLoadLoss,
    isAwaitingReception: s.isAwaitingReception,
    hasActualShortage: s.hasActualShortage,
    pendingDeliveryCount: s.pendingDeliveryCount,
    trueVariance: s.trueVariance,
    shortageParty: s.shortageParty,
    loggedLostVolume: s.loggedLostVolume,
    primaryLossLabel: s.primaryLossLabel,
    completeLossFinancialTotal: s.completeLossFinancialTotal,
    driverTransportFee: s.driverTransportFee,
    totalDeduction: s.totalDeduction,
    netTransportFeePaid: s.netTransportFeePaid,
    statCards: finalizeStatCards(s),
    checks,
    canFinalizeNow: checks.every((c) => c.pass),
    shortageChargeText: shortageChargeText(s),
    confirmMessage: finalizeConfirmMessage(s),
  };
}

export type FinalizeView = ReturnType<typeof finalizeView>;

export type IncidentInput = { lossType: string; lostQuantity: string; expensesIncurred: string; comment: string };

/** First problem with a product-loss entry, or null when it can be sent. */
export function incidentError(
  input: IncidentInput,
  limits: { maxLosableVolume: number },
  rules: { isKnownType: boolean; notesRequired: boolean }
): string | null {
  const quantity = Number(input.lostQuantity || 0);
  if (!input.lossType || !rules.isKnownType) return "Select an incident type";
  if (!input.lostQuantity || quantity <= 0) return "Lost quantity must be greater than 0";
  if (quantity > limits.maxLosableVolume) return `Incident quantity cannot exceed ${L(limits.maxLosableVolume)} L.`;
  if (Number(input.expensesIncurred || 0) < 0) return "Expenses cannot be negative";
  if (rules.notesRequired && !input.comment.trim()) {
    return "Describe what happened — notes are required for this incident type";
  }
  return null;
}

/** True when this entry loses the whole load, so the trip closes as LOSS. */
export function incidentCompletesLoad(
  quantity: number,
  s: Pick<TransportSummary, "distributedVolume" | "loggedLostVolume" | "effectiveLoadedVolume">
): boolean {
  return s.distributedVolume < 0.001 && quantity + s.loggedLostVolume >= s.effectiveLoadedVolume - 0.001;
}
