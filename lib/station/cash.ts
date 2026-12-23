import { prisma } from "@/lib/db/client";
import { EXCEPTION_RULES } from "@/lib/exceptions/rules";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, hasPermission, type TenantActor } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { postLodgementQuietly } from "@/lib/ledger/cash-custody";

/**
 * STN-008 (US-4.1, W2): cash custody at a station.
 *
 *   cash in hand = cash tenders on station days − lodgements − cash expenses
 *   in the safe  = safe drops − lodgements; the rest is still in the tills
 *
 * Lodgements are recorded → confirmed (by someone else, against the bank
 * credit) or disputed; a mistaken entry is voided. One slip, one lodgement:
 * the teller/slip reference is unique per bank account. A lodgement still
 * unconfirmed after the policy's days raises an exception.
 */

export type CashInput = { type: "SAFE_DROP" | "LODGEMENT"; amount: number; occurredAt?: Date | null; bankAccountId?: string | null; reference?: string | null; slipUrl?: string | null; note?: string | null };

const n = (v: unknown) => Number(v ?? 0);
const LIVE = { not: "VOIDED" } as const;

export async function cashPosition(tenantId: string, stationId: string) {
  const [cashIn, drops, lodged, pending, expenses] = await Promise.all([
    prisma.stationDayTender.aggregate({ where: { tenantId, method: "CASH", day: { stationId } }, _sum: { amount: true } }),
    prisma.cashMovement.aggregate({ where: { tenantId, stationId, type: "SAFE_DROP", status: LIVE }, _sum: { amount: true } }),
    prisma.cashMovement.aggregate({ where: { tenantId, stationId, type: "LODGEMENT", status: LIVE }, _sum: { amount: true } }),
    prisma.cashMovement.aggregate({ where: { tenantId, stationId, type: "LODGEMENT", status: "RECORDED" }, _sum: { amount: true }, _count: true }),
    prisma.expense.aggregate({ where: { tenantId, stationId, paymentMethod: "CASH", status: "APPROVED" }, _sum: { amount: true } }),
  ]);
  const collected = n(cashIn._sum.amount);
  const lodgedTotal = n(lodged._sum.amount);
  const spent = n(expenses._sum.amount);
  const inHand = collected - lodgedTotal - spent;
  const inSafe = Math.max(0, n(drops._sum.amount) - lodgedTotal);
  return {
    collected,
    lodged: lodgedTotal,
    cashExpenses: spent,
    inHand,
    inSafe,
    inTills: inHand - inSafe,
    awaitingBank: { amount: n(pending._sum.amount), count: pending._count },
  };
}

export async function recordCash(actor: TenantActor, stationId: string, input: CashInput) {
  if (!(input.amount > 0)) throw new DomainError(400, "validation_error", "Enter an amount above zero.");
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId: actor.tenantId }, select: { id: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const pos = await cashPosition(actor.tenantId, stationId);
  if (input.type === "SAFE_DROP" && input.amount > pos.inTills + 0.005) {
    throw new DomainError(409, "insufficient_cash", `Only ₦${pos.inTills.toLocaleString("en-NG")} is recorded as in the tills. Record the day's cash tender first.`);
  }
  let bankAccountId: string | null = null;
  let reference: string | null = null;
  if (input.type === "LODGEMENT") {
    if (input.amount > pos.inHand + 0.005) {
      throw new DomainError(409, "insufficient_cash", `Only ₦${pos.inHand.toLocaleString("en-NG")} is recorded as cash in hand at this station.`);
    }
    reference = input.reference?.trim() || null;
    if (!input.bankAccountId || !reference) throw new DomainError(400, "validation_error", "A lodgement needs the bank account and the teller or slip number.");
    const account = await prisma.bankAccount.findFirst({ where: { id: input.bankAccountId, tenantId: actor.tenantId, scope: "STATION" }, select: { id: true } });
    if (!account) throw new DomainError(400, "validation_error", "Choose one of the station bank accounts.");
    bankAccountId = account.id;
    const dup = await prisma.cashMovement.findFirst({ where: { tenantId: actor.tenantId, bankAccountId, reference }, select: { id: true } });
    if (dup) throw new DomainError(409, "duplicate_slip", "This teller or slip number has already been recorded for that bank account.");
  }
  try {
    const row = await prisma.cashMovement.create({
      data: {
        tenantId: actor.tenantId,
        stationId,
        type: input.type,
        amount: input.amount,
        occurredAt: input.occurredAt ?? new Date(),
        bankAccountId,
        reference,
        slipUrl: input.slipUrl || null,
        note: input.note?.trim() || null,
        recordedById: actor.userId,
      },
    });
    // FIN-007 / D-53: a lodgement moves cash on hand to cash in transit in the books.
    if (row.type === "LODGEMENT") await postLodgementQuietly(row.id);
    return row;
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") throw new DomainError(409, "duplicate_slip", "This teller or slip number has already been recorded for that bank account.");
    throw err;
  }
}

export async function decideCash(actor: TenantActor, id: string, action: "confirm" | "dispute" | "void", note?: string | null) {
  const m = await prisma.cashMovement.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!m) throw new DomainError(404, "not_found", "Cash entry not found.");
  if (action === "void") {
    if (m.status === "CONFIRMED" || m.status === "VOIDED") throw new DomainError(409, "invalid_transition", "Confirmed or voided entries can't be voided.");
    if (m.recordedById !== actor.userId && !actor.isOwner) throw new DomainError(403, "forbidden", "Only the person who recorded it (or the owner) can void it.");
    if (!note?.trim()) throw new DomainError(400, "reason_required", "Say why this entry is wrong.");
  } else {
    if (m.type !== "LODGEMENT") throw new DomainError(409, "invalid_transition", "Only lodgements are confirmed against the bank.");
    if (m.status !== "RECORDED" && !(m.status === "DISPUTED" && action === "confirm")) throw new DomainError(409, "invalid_transition", "This lodgement has already been decided.");
    if (!hasPermission(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key)) throw new DomainError(403, "forbidden", "You need bank account rights to confirm lodgements.");
    if (m.recordedById === actor.userId && !actor.isOwner) throw new DomainError(403, "sod_self_review", "Someone else must confirm a lodgement you recorded.");
    if (action === "dispute" && !note?.trim()) throw new DomainError(400, "reason_required", "Say what doesn't match the bank.");
  }
  const status = action === "confirm" ? "CONFIRMED" : action === "dispute" ? "DISPUTED" : "VOIDED";
  const row = await prisma.cashMovement.update({ where: { id }, data: { status, decidedById: actor.userId, decidedAt: new Date(), decisionNote: note?.trim() || null } });
  // FIN-007 / D-53: confirmed → cleared to the bank; voided → the lodgement journal is reversed.
  if (row.type === "LODGEMENT") await postLodgementQuietly(row.id);
  return row;
}

/** Job: lodgements not confirmed in time become exceptions (once each). */
export async function flagOverdueLodgements(now = new Date()) {
  const open = await prisma.cashMovement.findMany({
    where: { type: "LODGEMENT", status: { in: ["RECORDED", "DISPUTED"] } },
    select: { id: true, tenantId: true, stationId: true, amount: true, occurredAt: true, reference: true, recordedById: true, status: true, bankAccount: { select: { bankName: true } } },
    take: 2000,
  });
  const days = new Map<string, number>();
  let flagged = 0;
  for (const m of open) {
    if (!days.has(m.tenantId)) days.set(m.tenantId, (await getTenantPolicy(m.tenantId, now)).cash.lodgementConfirmDays);
    const limit = days.get(m.tenantId)!;
    if (now.getTime() - m.occurredAt.getTime() < limit * 86_400_000) continue;
    const key = `lodgement-overdue:${m.id}`;
    const existing = await prisma.ticket.findUnique({ where: { sourceKey: key }, select: { id: true } });
    if (existing) continue;
    await prisma.ticket.create({
      data: {
        tenantId: m.tenantId,
        stationId: m.stationId,
        raisedById: m.recordedById,
        category: "CASH_DISCREPANCY",
        severity: EXCEPTION_RULES.CASH_DISCREPANCY.severity,
        origin: "SYSTEM",
        title: `Lodgement of ₦${n(m.amount).toLocaleString("en-NG")} not confirmed by the bank`,
        description: `Slip ${m.reference ?? "—"} to ${m.bankAccount?.bankName ?? "the bank"} on ${m.occurredAt.toISOString().slice(0, 10)} is still ${m.status === "DISPUTED" ? "disputed" : "unconfirmed"} after ${limit} day${limit === 1 ? "" : "s"}. Check the bank statement and confirm or dispute it.`,
        status: "OPEN",
        sourceKey: key,
      },
    });
    flagged++;
  }
  return { checked: open.length, flagged };
}
