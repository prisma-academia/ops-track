import { DomainError } from "@/lib/api/domain-error";
import { moneyString, roundMoney, toDecimal, type DecimalInput, type Money } from "@/lib/shared/money";
import { assertBusinessDate, type BusinessDate } from "@/lib/shared/time";

/**
 * DM-002: the pure rules a journal must meet before it is written. The
 * database enforces the same rules again (balance trigger, line check,
 * period lock, immutability), so a bug here cannot post a bad journal; this
 * layer exists to give a clear 4xx instead of a failed commit.
 */

export type LineDimensions = {
  stationId?: string | null;
  tripId?: string | null;
  orderId?: string | null;
  partyType?: string | null;
  partyId?: string | null;
  productCode?: string | null;
  litres?: DecimalInput | null;
  memo?: string | null;
};

export type DraftLine = LineDimensions & {
  accountId: string;
  debit?: DecimalInput | null;
  credit?: DecimalInput | null;
};

export type NormalLine = LineDimensions & {
  lineNo: number;
  accountId: string;
  /** Fixed-point strings, exactly one of them non-zero. */
  debit: string;
  credit: string;
};

export type DraftJournal = {
  businessDate: string;
  sourceType: string;
  sourceId?: string | null;
  description: string;
  idempotencyKey: string;
  lines: DraftLine[];
};

const amount = (v: DecimalInput | null | undefined): Money => roundMoney(v ?? 0);

/** Validate and normalise. Lines with neither side are dropped; lines with both are rejected. */
export function normaliseJournal(draft: DraftJournal): { businessDate: BusinessDate; period: string; lines: NormalLine[]; total: string } {
  let businessDate: BusinessDate;
  try {
    businessDate = assertBusinessDate(draft.businessDate);
  } catch {
    throw new DomainError(400, "validation_error", "Journal date must be a calendar date (YYYY-MM-DD).");
  }
  if (!draft.description.trim()) throw new DomainError(400, "validation_error", "A journal needs a description.");
  if (!draft.sourceType.trim()) throw new DomainError(400, "validation_error", "A journal needs a source type.");
  if (!draft.idempotencyKey.trim()) throw new DomainError(400, "validation_error", "A journal needs an idempotency key.");

  const lines: NormalLine[] = [];
  let debits = roundMoney(0);
  let credits = roundMoney(0);
  for (const l of draft.lines) {
    let d: Money, c: Money;
    try {
      d = amount(l.debit);
      c = amount(l.credit);
    } catch {
      throw new DomainError(400, "validation_error", "Journal amounts must be numbers.");
    }
    if (d.isNegative() || c.isNegative()) throw new DomainError(400, "ledger_bad_line", "Debits and credits can't be negative; swap the side instead.");
    if (!d.isZero() && !c.isZero()) throw new DomainError(400, "ledger_bad_line", "A journal line is either a debit or a credit, not both.");
    if (d.isZero() && c.isZero()) continue;
    debits = debits.plus(d);
    credits = credits.plus(c);
    lines.push({
      ...l,
      litres: l.litres === null || l.litres === undefined ? null : toDecimal(l.litres).toFixed(),
      lineNo: lines.length + 1,
      accountId: l.accountId,
      debit: moneyString(d),
      credit: moneyString(c),
    });
  }
  if (lines.length < 2) throw new DomainError(400, "ledger_unbalanced", "A journal needs at least one debit and one credit.");
  if (!debits.equals(credits)) {
    throw new DomainError(400, "ledger_unbalanced", `Debits (${moneyString(debits)}) and credits (${moneyString(credits)}) must be equal.`);
  }
  return { businessDate, period: businessDate.slice(0, 7), lines, total: moneyString(debits) };
}

/** The mirror image of a journal's lines (each debit becomes a credit and vice versa). */
export function reversalLines<T extends { debit: DecimalInput; credit: DecimalInput }>(lines: T[]): (T & { debit: string; credit: string })[] {
  return lines.map((l) => ({ ...l, debit: moneyString(l.credit), credit: moneyString(l.debit) }));
}

/** Signed balance of an account from its debit and credit totals (debit-normal for assets and expenses). */
export function signedBalance(type: "ASSET" | "LIABILITY" | "EQUITY" | "REVENUE" | "EXPENSE", debit: DecimalInput, credit: DecimalInput): Money {
  const d = toDecimal(debit);
  const c = toDecimal(credit);
  return type === "ASSET" || type === "EXPENSE" ? d.minus(c) : c.minus(d);
}
