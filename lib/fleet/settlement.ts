import type { Prisma } from "@/lib/generated/prisma/client";
import { postSettlementQuietly } from "@/lib/ledger/settlement";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { assertApproval } from "@/lib/auth/approvals";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { tripFleetSettings } from "@/lib/fleet/trip";
import { computeSettlement, type SettlementLine, type SettlementResult } from "@/lib/fleet/settlement-formula";
import type { FleetSettings } from "@/lib/fleet/fleet-settings";
import { fleetLedgerWhere } from "@/lib/finance/fleet-ledger";
import { acceptedAdjustments } from "@/lib/fleet/settlement-disputes";

/**
 * FLT-005 (W8, L10): settle each finished trip once. Prepare computes the
 * figures; someone other than the preparer approves them, which freezes
 * them; a disputed settlement is recomputed. Paid is always derived from
 * TRANSPORT_PAYMENT transactions, and the transporter's balance is approved
 * nets minus payments (negative: the transporter owes the company).
 */
export const settlementMachine = defineMachine<"NONE" | "COMPUTED" | "APPROVED" | "DISPUTED", "prepare" | "approve" | "dispute">("trip_settlement", {
  prepare: { from: ["NONE", "COMPUTED", "DISPUTED"], to: "COMPUTED", label: "Prepare the settlement" },
  approve: { from: ["COMPUTED"], to: "APPROVED", label: "Approve the settlement" },
  dispute: { from: ["COMPUTED"], to: "DISPUTED", label: "Dispute the settlement" },
});

type Actor = { tenantId: string; userId: string; isOwner: boolean; permissions: ReadonlySet<string> };

/** What the settlement formula needs from a trip (also used by the DM-009 fee variance report). */
export const SETTLEMENT_TRIP_INCLUDE = {
  settlement: { select: { id: true, status: true } },
  order: { select: { pricePerLitre: true, loadingCostPerLitre: true, supplierShortageLiters: true, supplierRecord: { select: { supplierType: true } } } },
  lossLogs: true,
  deliveries: { select: { id: true, litersDespatched: true, litersReceived: true, litersReturned: true, shortageDeducted: true, transportRate: true, transportCost: true, amountPerLiter: true, station: { select: { name: true } }, customer: { select: { name: true } } } },
} satisfies Prisma.TransportInclude;

type SettlementTrip = Prisma.TransportGetPayload<{ include: typeof SETTLEMENT_TRIP_INCLUDE }>;

/** Run the one settlement formula on a trip under the tenant settings (the trip keeps its own fleet-settings snapshot). */
export function settleTrip(trip: SettlementTrip, tenantSettings: ReturnType<typeof parseTenantSettings>): { fleet: FleetSettings; result: SettlementResult } {
  const fleet = tripFleetSettings(trip.fleetSettingsSnapshot, tenantSettings.fleet);
  const result = computeSettlement({
    litersCarried: Number(trip.litersCarried),
    ratePerLiter: Number(trip.ratePerLiter),
    originToDepotFee: tenantSettings.originToDepotFee,
    maintenanceCost: Number(trip.maintenanceCost),
    destination: trip.destination,
    deliveries: trip.deliveries.map((d) => ({ ...d, label: d.station?.name ?? d.customer?.name ?? "Drop" })),
    lossLogs: trip.lossLogs,
    supplierType: trip.order?.supplierRecord?.supplierType ?? null,
    order: { pricePerLitre: Number(trip.order?.pricePerLitre ?? 0), loadingCostPerLitre: Number(trip.order?.loadingCostPerLitre ?? 0), supplierShortageLiters: Number(trip.order?.supplierShortageLiters ?? 0) },
    fleet,
  });
  return { fleet, result };
}

export async function prepareSettlement(actor: Actor, transportId: string, now = new Date()) {
  const trip = await prisma.transport.findFirst({
    where: { id: transportId, tenantId: actor.tenantId },
    include: SETTLEMENT_TRIP_INCLUDE,
  });
  if (!trip) throw new DomainError(404, "not_found", "Transport not found.");
  if (trip.status !== "COMPLETED" && trip.status !== "LOSS") {
    throw new DomainError(409, "trip_not_finished", "Settle a trip once it is completed or closed as a loss.");
  }
  const from = trip.settlement?.status ?? "NONE";
  settlementMachine.next(from, "prepare");

  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { settingsJson: true } });
  const tenantSettings = parseTenantSettings(tenant?.settingsJson);
  const { fleet, result } = settleTrip(trip, tenantSettings);

  const data = {
    transporterId: trip.transporterId,
    status: "COMPUTED" as const,
    feeGross: result.feeGross,
    deductionsTotal: result.deductionsTotal,
    feeNet: result.feeNet,
    lines: { gross: result.gross, deductions: result.deductions } as unknown as Prisma.InputJsonValue,
    settingsSnapshot: { fleet, originToDepotFee: tenantSettings.originToDepotFee } as unknown as Prisma.InputJsonValue,
    computedAt: now,
    computedById: actor.userId,
    approvedAt: null,
    approvedById: null,
  };
  return prisma.$transaction(async (tx) => {
    const row = trip.settlement
      ? await tx.tripSettlement.update({ where: { id: trip.settlement.id }, data })
      : await tx.tripSettlement.create({ data: { ...data, tenantId: actor.tenantId, transportId: trip.id } });
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "TripSettlement", aggregateId: row.id, action: "prepare", fromState: from === "NONE" ? null : from, toState: "COMPUTED", actorId: actor.userId });
    return row;
  });
}

export async function actOnSettlement(actor: Actor, settlementId: string, input: { action: "approve" } | { action: "dispute"; reason: string }, now = new Date()) {
  const s = await prisma.tripSettlement.findFirst({ where: { id: settlementId, tenantId: actor.tenantId } });
  if (!s) throw new DomainError(404, "not_found", "Settlement not found.");
  const to = settlementMachine.next(s.status, input.action);
  if (input.action === "approve") {
    await assertApproval({ ...actor }, "settlement.approve", { permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, recordedById: s.computedById, amount: Math.abs(Number(s.feeNet)) });
  }
  const row = await prisma.$transaction(async (tx) => {
    const updated = await tx.tripSettlement.update({
      where: { id: s.id },
      data: input.action === "approve" ? { status: "APPROVED", approvedAt: now, approvedById: actor.userId } : { status: "DISPUTED", disputeReason: input.reason },
    });
    await recordTransition(tx, { tenantId: actor.tenantId, aggregateType: "TripSettlement", aggregateId: s.id, action: input.action, fromState: s.status, toState: to, actorId: actor.userId, reason: input.action === "dispute" ? input.reason : null });
    return updated;
  });
  // DM-003: an approved settlement is final, so it posts once (never blocks the approval).
  if (input.action === "approve") await postSettlementQuietly(row.id);
  return row;
}

/** Reopening a trip: an approved settlement blocks it; a draft one is discarded. */
export async function releaseSettlementForReopen(transportId: string) {
  const s = await prisma.tripSettlement.findUnique({ where: { transportId }, select: { id: true, status: true } });
  if (!s) return;
  if (s.status === "APPROVED") throw new DomainError(409, "trip_settled", "This trip's settlement is approved; it can't be reopened.");
  await prisma.tripSettlement.delete({ where: { id: s.id } });
}

const paymentsWhere = (tenantId: string, transporterId: string, range?: { gte?: Date; lt?: Date }) =>
  fleetLedgerWhere({ tenantId, type: "OUTFLOW", category: "TRANSPORT_PAYMENT", OR: [{ transporterId }, { transport: { transporterId } }], ...(range ? { createdAt: range } : {}) });

/** What the company owes the transporter (positive) or the transporter owes (negative), at a date. Q20: accepted dispute adjustments count from the day they were accepted. */
export async function transporterBalance(tenantId: string, transporterId: string, asOf = new Date()) {
  const [settled, paid, adjusted] = await Promise.all([
    prisma.tripSettlement.aggregate({ where: { tenantId, transporterId, status: "APPROVED", approvedAt: { lt: asOf } }, _sum: { feeNet: true } }),
    prisma.transaction.aggregate({ where: paymentsWhere(tenantId, transporterId, { lt: asOf }), _sum: { amount: true } }),
    prisma.settlementDispute.aggregate({ where: { tenantId, transporterId, status: "ACCEPTED", decidedAt: { lt: asOf } }, _sum: { adjustmentAmount: true } }),
  ]);
  const adjustments = Number(adjusted._sum.adjustmentAmount ?? 0);
  const owed = Math.round((Number(settled._sum.feeNet ?? 0) + adjustments) * 100) / 100;
  const payments = Number(paid._sum.amount ?? 0);
  return { settled: owed, paid: payments, adjustments, balance: Math.round((owed - payments) * 100) / 100 };
}

export type StatementEntry = { date: string; kind: "settlement" | "payment" | "adjustment"; label: string; amount: number; transportId: string | null; lines?: { gross: SettlementLine[]; deductions: SettlementLine[] } };

/** US-10.2: a transporter's statement for a period: opening balance, settled trips, payments, closing balance. */
export async function transporterStatement(tenantId: string, transporterId: string, from: Date, to: Date) {
  const transporter = await prisma.transporter.findFirst({ where: { id: transporterId, tenantId }, select: { id: true, name: true } });
  if (!transporter) throw new DomainError(404, "not_found", "Transporter not found.");
  const [opening, settlements, payments, adjustments] = await Promise.all([
    transporterBalance(tenantId, transporterId, from),
    prisma.tripSettlement.findMany({
      where: { tenantId, transporterId, status: "APPROVED", approvedAt: { gte: from, lt: to } },
      select: { transportId: true, approvedAt: true, feeNet: true, lines: true, transport: { select: { destination: true, litersCarried: true } } },
      orderBy: { approvedAt: "asc" },
    }),
    prisma.transaction.findMany({ where: paymentsWhere(tenantId, transporterId, { gte: from, lt: to }), select: { transportId: true, amount: true, createdAt: true, description: true }, orderBy: { createdAt: "asc" } }),
    acceptedAdjustments(tenantId, transporterId, { gte: from, lt: to }),
  ]);
  const entries: StatementEntry[] = [
    ...settlements.map((s) => ({
      date: s.approvedAt!.toISOString(),
      kind: "settlement" as const,
      label: `Trip to ${s.transport.destination} (${Number(s.transport.litersCarried).toLocaleString("en-NG")} L)`,
      amount: Number(s.feeNet),
      transportId: s.transportId,
      lines: s.lines as unknown as StatementEntry["lines"],
    })),
    ...payments.map((p) => ({ date: p.createdAt.toISOString(), kind: "payment" as const, label: p.description || "Payment", amount: -Number(p.amount), transportId: p.transportId })),
    // Q20: an accepted dispute on an approved settlement, on the statement of the month it was accepted.
    ...adjustments.map((a) => ({ date: a.decidedAt!.toISOString(), kind: "adjustment" as const, label: `Adjustment (dispute accepted)${a.decisionNote ? `: ${a.decisionNote}` : ""}`.slice(0, 240), amount: Number(a.adjustmentAmount ?? 0), transportId: a.transportId })),
  ].sort((a, b) => a.date.localeCompare(b.date));
  const closing = Math.round((opening.balance + entries.reduce((s, e) => s + e.amount, 0)) * 100) / 100;
  return { transporter, from: from.toISOString(), to: to.toISOString(), opening: opening.balance, entries, closing };
}
