import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { money, moneyString, roundMoney, sumMoney, toDecimal, type DecimalInput, type Money } from "@/lib/shared/money";
import { postEvent } from "@/lib/ledger/events";
import { reverseJournal } from "@/lib/ledger/post";
import type { RuleLine, RuleOutput } from "@/lib/ledger/posting-rules";
import type { LineDimensions } from "@/lib/ledger/journal-rules";

/**
 * FLT-010 / FLT-006 follow-ups: the fleet events that move money outside a
 * trip settlement, posted to the ledger (DM-003 chart, `09` §4.3).
 *
 * Driver cash on a trip (FLT-010). The driver is staff, so what they hold sits
 * in staff receivables 1210, on the trip:
 *
 *   advance handed over   Dr 1210 staff receivables / Cr 1000 cash on hand
 *   expense on a receipt  Dr 5100 transport cost    / Cr 1210
 *   settled, driver owed us (balance > 0):
 *     cash back           Dr 1000 / Cr 1210
 *     transfer back       Dr 1100 / Cr 1210
 *     through pay         Dr 6000 / Cr 1210  (the pay run books only the net)
 *     written off         Dr 6000 / Cr 1210
 *   settled, we owed the driver (balance < 0): the mirror, Dr 1210 against
 *     1000 / 1100 / 6000.
 *
 * A voided line has its journal reversed; reopening a settlement reverses the
 * settlement's journal, and the next settlement posts afresh.
 *
 * Insurance recovered on an incident (FLT-006), when the claim is SETTLED:
 *   Dr 1100 bank / Cr 5200 product losses (litres were lost) or 6000
 *   operating expenses (towing, repairs only). A changed amount reverses the
 *   last journal and posts the new one; a claim moved off SETTLED reverses it.
 *
 * Q20: an accepted dispute on an approved trip settlement is an adjustment:
 *   more owed to the transporter (> 0)  Dr 5100 transport cost / Cr 2010 transporter payable
 *   less owed (< 0)                     Dr 1220 transporter receivable / Cr 5100
 *   dated when it was accepted, so it sits with the next statement.
 *
 * Every post is best effort after the business write commits (the
 * `ledger:sync` command catches up), and each has its own key, so posting
 * twice is a no-op.
 */

const dr = (code: string, v: Money, dims: LineDimensions = {}): RuleLine => ({ ...dims, code, debit: moneyString(v) });
const cr = (code: string, v: Money, dims: LineDimensions = {}): RuleLine => ({ ...dims, code, credit: moneyString(v) });

function out(sourceType: string, description: string, lines: RuleLine[]): RuleOutput {
  const kept = lines.filter((l) => !toDecimal(l.debit ?? 0).isZero() || !toDecimal(l.credit ?? 0).isZero());
  const d = sumMoney(kept.map((l) => l.debit ?? 0));
  const c = sumMoney(kept.map((l) => l.credit ?? 0));
  if (!d.equals(c)) throw new Error(`fleet posting rule ${sourceType} is unbalanced: ${d.toFixed(2)} vs ${c.toFixed(2)}`);
  return { sourceType, description, lines: kept };
}

const positive = (v: DecimalInput) => {
  const d = roundMoney(v);
  return d.isNegative() ? d.negated() : d;
};

// ── Pure rules ──────────────────────────────────────────────────────────────

export type CashLineForLedger = { kind: "ADVANCE" | "EXPENSE"; category: string; amount: DecimalInput; tripId: string };

/** One trip cash line (advance or expense) as journal lines. */
export function tripCashLineRule(l: CashLineForLedger): RuleOutput {
  const v = positive(l.amount);
  const dims = { tripId: l.tripId };
  const label = l.category.toLowerCase().replace(/_/g, " ");
  return l.kind === "ADVANCE"
    ? out("TripCash", "Driver advance", [dr("1210", v, { ...dims, memo: `Driver advance: ${label}` }), cr("1000", v, dims)])
    : out("TripCash", "Driver trip expense", [dr("5100", v, { ...dims, memo: `Driver expense: ${label}` }), cr("1210", v, dims)]);
}

export type CashSettlementForLedger = { tripId: string; balance: DecimalInput; method: "CASH" | "TRANSFER" | "SALARY_DEDUCTION" | "WRITE_OFF" };

const SETTLE_ACCOUNT: Record<CashSettlementForLedger["method"], string> = { CASH: "1000", TRANSFER: "1100", SALARY_DEDUCTION: "6000", WRITE_OFF: "6000" };
const SETTLE_MEMO: Record<CashSettlementForLedger["method"], string> = { CASH: "in cash", TRANSFER: "by transfer", SALARY_DEDUCTION: "through pay", WRITE_OFF: "written off" };

/** The driver's trip balance cleared: > 0 the driver hands it back, < 0 the company pays the driver. Zero posts nothing. */
export function tripCashSettlementRule(s: CashSettlementForLedger): RuleOutput {
  const bal = roundMoney(s.balance);
  const v = positive(bal);
  const dims = { tripId: s.tripId };
  const other = SETTLE_ACCOUNT[s.method];
  if (bal.isNegative()) {
    return out("TripCashSettlement", `Driver paid what the trip owed them, ${SETTLE_MEMO[s.method]}`, [dr("1210", v, { ...dims, memo: "Driver balance cleared" }), cr(other, v, { ...dims, memo: `Owed to the driver, ${SETTLE_MEMO[s.method]}` })]);
  }
  return out("TripCashSettlement", `Driver's trip balance settled ${SETTLE_MEMO[s.method]}`, [dr(other, v, { ...dims, memo: `Driver balance ${SETTLE_MEMO[s.method]}` }), cr("1210", v, { ...dims, memo: "Driver balance cleared" })]);
}

/** Insurance recovered on a trip incident. */
export function incidentRecoveryRule(i: { tripId: string; amount: DecimalInput; productLost: boolean; claimRef?: string | null }): RuleOutput {
  const v = positive(i.amount);
  const memo = `Insurance recovery${i.claimRef ? ` (claim ${i.claimRef})` : ""}`.slice(0, 200);
  return out("InsuranceRecovery", "Insurance recovered on an incident", [dr("1100", v, { tripId: i.tripId, memo }), cr(i.productLost ? "5200" : "6000", v, { tripId: i.tripId, memo })]);
}

/** Q20: an accepted settlement dispute as journal lines (sign as the statement shows it). */
export function settlementAdjustmentRule(a: { tripId: string; transporterId: string; amount: DecimalInput; memo?: string | null }): RuleOutput {
  const bal = roundMoney(a.amount);
  const v = positive(bal);
  const party = { tripId: a.tripId, partyType: "Transporter", partyId: a.transporterId };
  const memo = (a.memo ? `Settlement adjustment: ${a.memo}` : "Settlement adjustment").slice(0, 200);
  return bal.isNegative()
    ? out("SettlementAdjustment", "Trip settlement adjusted down (dispute accepted)", [dr("1220", v, { ...party, memo }), cr("5100", v, { tripId: a.tripId, memo })])
    : out("SettlementAdjustment", "Trip settlement adjusted up (dispute accepted)", [dr("5100", v, { tripId: a.tripId, memo }), cr("2010", v, { ...party, memo })]);
}

// ── Wiring ──────────────────────────────────────────────────────────────────

const lineKey = (id: string) => `trip-cash-line:${id}`;
const settlementKey = (id: string) => `trip-cash-settlement:${id}`;

async function liveJournal(tenantId: string, idempotencyKey: string) {
  return prisma.journal.findFirst({ where: { tenantId, idempotencyKey, status: "POSTED", reversalOfId: null }, select: { id: true } });
}

/**
 * Bring the ledger in line with a trip's cash as it is now: every live line
 * posted, every voided line reversed, the current settlement posted and any
 * earlier (reopened) settlement reversed. Safe to run any time.
 */
export async function syncTripCash(tenantId: string, transportId: string, actorId?: string | null) {
  const [lines, settlement, policy] = await Promise.all([
    prisma.tripCashLine.findMany({ where: { tenantId, transportId }, select: { id: true, kind: true, category: true, amount: true, occurredAt: true, voidedAt: true, voidedById: true, voidReason: true, recordedById: true } }),
    // Q12: a settlement waiting for a second person posts nothing until it is approved.
    prisma.tripCashSettlement.findFirst({ where: { tenantId, transportId, status: "SETTLED" }, select: { id: true, balance: true, method: true, settledAt: true, settledById: true, approvedAt: true, approvedById: true } }),
    getTenantPolicy(tenantId),
  ]);
  const tz = policy.timezone;
  let posted = 0;
  let reversed = 0;
  for (const l of lines) {
    if (l.voidedAt) {
      const live = await liveJournal(tenantId, lineKey(l.id));
      if (live) {
        await reverseJournal({ tenantId, journalId: live.id, reason: `Trip cash line voided: ${l.voidReason ?? "no reason recorded"}`.slice(0, 500), createdById: l.voidedById ?? actorId ?? null, businessDate: businessDateOf(l.voidedAt, tz) });
        reversed++;
      }
      continue;
    }
    if (!money(String(l.amount)).gt(0)) continue;
    const j = await postEvent(tripCashLineRule({ kind: l.kind, category: l.category, amount: String(l.amount), tripId: transportId }), {
      tenantId, businessDate: businessDateOf(l.occurredAt, tz), idempotencyKey: lineKey(l.id), sourceId: l.id, createdById: l.recordedById.startsWith("driver-link:") ? null : l.recordedById,
    });
    if (j) posted++;
  }

  // Settlements reopened since they posted: their row is gone, their journal stays live until reversed here.
  const settlementJournals = await prisma.journal.findMany({
    where: { tenantId, sourceType: "TripCashSettlement", status: "POSTED", reversalOfId: null, lines: { some: { tripId: transportId } } },
    select: { id: true, sourceId: true },
  });
  for (const j of settlementJournals) {
    if (settlement && j.sourceId === settlement.id) continue;
    await reverseJournal({ tenantId, journalId: j.id, reason: "Driver cash settlement reopened", createdById: actorId ?? null });
    reversed++;
  }
  if (settlement && !money(String(settlement.balance)).isZero()) {
    const j = await postEvent(tripCashSettlementRule({ tripId: transportId, balance: String(settlement.balance), method: settlement.method }), {
      tenantId, businessDate: businessDateOf(settlement.approvedAt ?? settlement.settledAt, tz), idempotencyKey: settlementKey(settlement.id), sourceId: settlement.id, createdById: settlement.approvedById ?? settlement.settledById,
    });
    if (j) posted++;
  }
  return { posted, reversed };
}

/** After a cash line, void, settlement or reopen commits: never fail the action over the ledger. */
export async function postTripCashQuietly(tenantId: string, transportId: string, actorId?: string | null) {
  try {
    await syncTripCash(tenantId, transportId, actorId);
  } catch (err) {
    logger.error({ err, transportId }, "ledger_trip_cash_post_failed");
  }
}

/** The incident's insurance recovery in the ledger: one live journal for the settled amount, none otherwise. */
export async function syncIncidentRecovery(tenantId: string, incidentId: string, actorId?: string | null) {
  const inc = await prisma.tripIncident.findFirst({ where: { id: incidentId, tenantId }, select: { id: true, transportId: true, claimStatus: true, claimRef: true, recoveredAmount: true, litresLost: true, updatedAt: true } });
  if (!inc) return null;
  const want = inc.claimStatus === "SETTLED" && inc.recoveredAmount !== null && money(String(inc.recoveredAmount)).gt(0) ? roundMoney(String(inc.recoveredAmount)) : null;
  const journals = await prisma.journal.findMany({
    where: { tenantId, sourceType: "InsuranceRecovery", sourceId: inc.id, reversalOfId: null },
    select: { id: true, status: true, lines: { select: { debit: true } } },
  });
  const live = journals.filter((j) => j.status === "POSTED");
  const liveAmount = (j: (typeof live)[number]) => sumMoney(j.lines.map((l) => String(l.debit)));
  if (want && live.length === 1 && liveAmount(live[0]).equals(want)) return { posted: false, reversed: 0 };
  let reversed = 0;
  for (const j of live) {
    await reverseJournal({ tenantId, journalId: j.id, reason: want ? "Insurance recovery amount changed" : "Insurance claim no longer settled", createdById: actorId ?? null });
    reversed++;
  }
  if (!want) return { posted: false, reversed };
  const policy = await getTenantPolicy(tenantId);
  await postEvent(incidentRecoveryRule({ tripId: inc.transportId, amount: want, productLost: money(String(inc.litresLost)).gt(0), claimRef: inc.claimRef }), {
    tenantId, businessDate: businessDateOf(inc.updatedAt, policy.timezone), idempotencyKey: `incident-recovery:${inc.id}:${journals.length + 1}`, sourceId: inc.id, createdById: actorId ?? null,
  });
  return { posted: true, reversed };
}

export async function postIncidentRecoveryQuietly(tenantId: string, incidentId: string, actorId?: string | null) {
  try {
    await syncIncidentRecovery(tenantId, incidentId, actorId);
  } catch (err) {
    logger.error({ err, incidentId }, "ledger_incident_recovery_post_failed");
  }
}

/** Q20: post an accepted settlement dispute once (its own key); anything else posts nothing. */
export async function syncSettlementDispute(tenantId: string, disputeId: string) {
  const d = await prisma.settlementDispute.findFirst({ where: { id: disputeId, tenantId }, select: { id: true, status: true, transportId: true, transporterId: true, adjustmentAmount: true, decidedAt: true, decidedById: true, decisionNote: true } });
  if (!d || d.status !== "ACCEPTED" || !d.decidedAt || d.adjustmentAmount === null || money(String(d.adjustmentAmount)).isZero()) return null;
  const policy = await getTenantPolicy(tenantId);
  return postEvent(settlementAdjustmentRule({ tripId: d.transportId, transporterId: d.transporterId ?? "own-fleet", amount: String(d.adjustmentAmount), memo: d.decisionNote }), {
    tenantId, businessDate: businessDateOf(d.decidedAt, policy.timezone), idempotencyKey: `settlement-dispute:${d.id}`, sourceId: d.id, createdById: d.decidedById,
  });
}

export async function postSettlementDisputeQuietly(tenantId: string, disputeId: string) {
  try {
    await syncSettlementDispute(tenantId, disputeId);
  } catch (err) {
    logger.error({ err, disputeId }, "ledger_settlement_dispute_post_failed");
  }
}
