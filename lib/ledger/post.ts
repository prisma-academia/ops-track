import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { getContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { moneyString, sumMoney } from "@/lib/shared/money";
import { businessDateOf, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { normaliseJournal, reversalLines, signedBalance, type DraftJournal } from "./journal-rules";

/**
 * DM-002: the only way journals are written. Posting is idempotent per
 * (tenant, idempotencyKey); numbers are sequential per tenant (a counter row
 * locked by the transaction); lines are immutable, so a mistake is corrected
 * by `reverseJournal`, which posts the mirror image and marks the original.
 *
 * Callers inside a business transaction pass their `tx`, so the journal
 * commits or rolls back with the event it records.
 */

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const withLines = { lines: { orderBy: { lineNo: "asc" } } } as const;
export type PostedJournal = Prisma.JournalGetPayload<{ include: typeof withLines }>;

export type PostInput = DraftJournal & { tenantId: string; createdById?: string | null };
type InternalInput = PostInput & { reversalOfId?: string };

async function nextNumber(tx: Tx, tenantId: string): Promise<number> {
  const row = await tx.journalCounter.upsert({
    where: { tenantId },
    create: { tenantId, lastNumber: 1 },
    update: { lastNumber: { increment: 1 } },
    select: { tenantId: true, lastNumber: true },
  });
  return row.lastNumber;
}

async function checkAccounts(tx: Tx, tenantId: string, accountIds: string[]) {
  const unique = [...new Set(accountIds)];
  const found = await tx.ledgerAccount.findMany({ where: { tenantId, id: { in: unique } }, select: { id: true, isActive: true, code: true } });
  if (found.length !== unique.length) throw new DomainError(400, "ledger_account_not_found", "A journal line points at an account that doesn't exist in this workspace.");
  const inactive = found.find((a) => !a.isActive);
  if (inactive) throw new DomainError(409, "ledger_account_inactive", `Account ${inactive.code} is inactive; reactivate it or post to another account.`);
}

async function postIn(tx: Tx, input: InternalInput): Promise<PostedJournal> {
  const existing = await tx.journal.findUnique({ where: { tenantId_idempotencyKey: { tenantId: input.tenantId, idempotencyKey: input.idempotencyKey } }, include: withLines });
  if (existing) return existing;

  const j = normaliseJournal(input);
  const period = await tx.accountingPeriod.findUnique({ where: { tenantId_period: { tenantId: input.tenantId, period: j.period } }, select: { status: true } });
  if (period?.status === "CLOSED") throw new DomainError(409, "period_closed", `${j.period} is closed for accounting. Post the correction in the current month, or ask the owner to reopen ${j.period}.`);
  await checkAccounts(tx, input.tenantId, j.lines.map((l) => l.accountId));
  const number = await nextNumber(tx, input.tenantId);
  return tx.journal.create({
    data: {
      tenantId: input.tenantId,
      number,
      businessDate: toDbDate(j.businessDate),
      period: j.period,
      sourceType: input.sourceType,
      sourceId: input.sourceId ?? null,
      description: input.description.trim(),
      idempotencyKey: input.idempotencyKey,
      createdById: input.createdById ?? null,
      // ID-008: posted in an OpsTrack support session (createdById is then the user viewed as).
      impersonationId: getContext()?.impersonation?.id ?? null,
      reversalOfId: input.reversalOfId ?? null,
      lines: {
        create: j.lines.map((l) => ({
          tenantId: input.tenantId,
          lineNo: l.lineNo,
          accountId: l.accountId,
          debit: l.debit,
          credit: l.credit,
          stationId: l.stationId ?? null,
          tripId: l.tripId ?? null,
          orderId: l.orderId ?? null,
          partyType: l.partyType ?? null,
          partyId: l.partyId ?? null,
          productCode: l.productCode ?? null,
          litres: (l.litres as string | null) ?? null,
          memo: l.memo ?? null,
        })),
      },
    },
    include: withLines,
  });
}

/** Post a balanced journal (inside `tx` when given, else in its own transaction). */
export function postJournal(input: PostInput, tx?: Tx): Promise<PostedJournal> {
  return tx ? postIn(tx, input) : prisma.$transaction((t) => postIn(t, input));
}

/**
 * Reverse a posted journal: a new journal with every line mirrored, dated
 * today in the tenant's time zone (or `businessDate`), so a closed month is
 * corrected in an open one. Reversing twice returns the same reversal.
 */
export async function reverseJournal(input: { tenantId: string; journalId: string; reason: string; createdById?: string | null; businessDate?: string; now?: Date }): Promise<PostedJournal> {
  const reason = input.reason.trim();
  if (reason.length < 3) throw new DomainError(400, "validation_error", "Give a reason for the reversal.");
  const policy = await getTenantPolicy(input.tenantId);
  const date = input.businessDate ?? businessDateOf(input.now ?? new Date(), policy.timezone);
  return prisma.$transaction(async (tx) => {
    const original = await tx.journal.findFirst({ where: { id: input.journalId, tenantId: input.tenantId }, include: { ...withLines, reversedBy: { include: withLines } } });
    if (!original) throw new DomainError(404, "not_found", "Journal not found.");
    if (original.reversedBy) return original.reversedBy;
    if (original.reversalOfId) throw new DomainError(409, "journal_is_reversal", "This journal is itself a reversal; post a new journal instead.");
    const posted = await postIn(tx, {
      tenantId: input.tenantId,
      businessDate: date,
      sourceType: original.sourceType,
      sourceId: original.sourceId,
      description: `Reversal of #${original.number}: ${reason}`,
      idempotencyKey: `reversal:${original.id}`,
      createdById: input.createdById ?? null,
      reversalOfId: original.id,
      lines: reversalLines(original.lines).map((l) => ({
        accountId: l.accountId,
        debit: l.debit,
        credit: l.credit,
        stationId: l.stationId,
        tripId: l.tripId,
        orderId: l.orderId,
        partyType: l.partyType,
        partyId: l.partyId,
        productCode: l.productCode,
        litres: l.litres?.toString() ?? null,
        memo: l.memo,
      })),
    });
    // The status flip is the only change the database allows on a posted journal.
    await tx.journal.update({ where: { id: original.id }, data: { status: "REVERSED" } });
    return posted;
  });
}

export type TrialBalanceRow = { accountId: string; code: string; name: string; type: string; debit: string; credit: string; balance: string };

/** Debit and credit totals per account up to and including `asOf` (YYYY-MM-DD). */
export async function trialBalance(tenantId: string, asOf?: string): Promise<{ rows: TrialBalanceRow[]; debit: string; credit: string }> {
  const sums = await prisma.journalLine.groupBy({
    by: ["accountId"],
    where: { tenantId, ...(asOf ? { journal: { businessDate: { lte: toDbDate(asOf as BusinessDate) } } } : {}) },
    _sum: { debit: true, credit: true },
  });
  const accounts = await prisma.ledgerAccount.findMany({ where: { tenantId, id: { in: sums.map((s) => s.accountId) } }, select: { id: true, code: true, name: true, type: true } });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const rows = sums
    .map((s) => {
      const a = byId.get(s.accountId)!;
      const debit = moneyString(s._sum.debit ?? 0);
      const credit = moneyString(s._sum.credit ?? 0);
      return { accountId: a.id, code: a.code, name: a.name, type: a.type, debit, credit, balance: moneyString(signedBalance(a.type, debit, credit)) };
    })
    .sort((x, y) => x.code.localeCompare(y.code));
  return { rows, debit: moneyString(sumMoney(rows.map((r) => r.debit))), credit: moneyString(sumMoney(rows.map((r) => r.credit))) };
}
