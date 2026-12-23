import { randomUUID } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, type BusinessDate } from "@/lib/shared/time";
import { moneyString, money } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { ownerDrawing } from "./posting-rules";

/**
 * FIN-004 (L11): owner drawings are not expenses; they post as their own
 * journal type (`OwnerDrawing`, Dr 3100 / Cr cash or bank), owner only, and
 * never appear in the P&L. The journal is the record: a wrong one is voided
 * by reversing it with a reason.
 */
export const OWNER_DRAWING = "OwnerDrawing";

export async function recordOwnerDrawing(input: {
  tenantId: string;
  actorId: string;
  amount: number;
  paidFrom: "cash" | "bank";
  stationId?: string | null;
  bankAccountId?: string | null;
  businessDate?: BusinessDate;
  note: string;
  /** A client-chosen key makes a retried submit post once. */
  key?: string;
}) {
  if (!(input.amount > 0)) throw new DomainError(400, "validation_error", "Enter an amount above zero.");
  const policy = await getTenantPolicy(input.tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const date = input.businessDate ?? today;
  if (date > today) throw new DomainError(400, "validation_error", "A drawing can't be dated in the future.");
  if (input.stationId) {
    const station = await prisma.station.findFirst({ where: { id: input.stationId, tenantId: input.tenantId }, select: { id: true } });
    if (!station) throw new DomainError(404, "not_found", "Station not found.");
  }
  let bankLabel: string | null = null;
  if (input.paidFrom === "bank") {
    if (!input.bankAccountId) throw new DomainError(400, "validation_error", "Choose the bank account the money came from.");
    const bank = await prisma.bankAccount.findFirst({ where: { id: input.bankAccountId, tenantId: input.tenantId }, select: { bankName: true, accountNumber: true } });
    if (!bank) throw new DomainError(404, "not_found", "Bank account not found.");
    bankLabel = `${bank.bankName} ${bank.accountNumber.slice(-4)}`;
  }
  const note = input.note.trim();
  if (note.length < 3) throw new DomainError(400, "validation_error", "Say what the drawing was for.");
  const memo = [note, bankLabel ? `from ${bankLabel}` : null].filter(Boolean).join(" · ").slice(0, 200);
  const journal = await postEvent(
    ownerDrawing({ amount: moneyString(input.amount), paidFrom: input.paidFrom, stationId: input.stationId ?? null, memo }),
    {
      tenantId: input.tenantId,
      businessDate: date,
      idempotencyKey: `owner-drawing:${input.key ?? randomUUID()}`,
      sourceId: input.bankAccountId ?? null,
      createdById: input.actorId,
      description: `Owner drawing: ${note}`.slice(0, 300),
    },
  );
  if (!journal) throw new DomainError(409, "before_ledger_cutover", "That date is before the books start (opening balances); choose a later date.");
  return journal;
}

export async function listOwnerDrawings(tenantId: string, opts: { from?: BusinessDate; to?: BusinessDate; take?: number } = {}) {
  const journals = await prisma.journal.findMany({
    where: {
      tenantId,
      sourceType: OWNER_DRAWING,
      reversalOfId: null,
      ...(opts.from || opts.to ? { businessDate: { ...(opts.from ? { gte: new Date(`${opts.from}T00:00:00Z`) } : {}), ...(opts.to ? { lte: new Date(`${opts.to}T00:00:00Z`) } : {}) } } : {}),
    },
    orderBy: [{ businessDate: "desc" }, { number: "desc" }],
    take: Math.min(opts.take ?? 100, 500),
    include: { lines: { include: { account: { select: { code: true } } } }, reversedBy: { select: { id: true, number: true, description: true, businessDate: true } } },
  });
  return journals.map((j) => {
    const draw = j.lines.find((l) => l.account.code === "3100");
    const from = j.lines.find((l) => l.account.code !== "3100");
    return {
      id: j.id,
      number: j.number,
      businessDate: j.businessDate.toISOString().slice(0, 10),
      description: j.description,
      amount: moneyString(draw?.debit ?? 0),
      paidFrom: from?.account.code === "1000" ? ("cash" as const) : ("bank" as const),
      stationId: draw?.stationId ?? null,
      memo: draw?.memo ?? null,
      createdById: j.createdById,
      voided: j.reversedBy ? { journalNumber: j.reversedBy.number, reason: j.reversedBy.description, businessDate: j.reversedBy.businessDate.toISOString().slice(0, 10) } : null,
    };
  });
}

/** Void a drawing: reverse its journal with a reason (owner only, enforced by the route). */
export async function voidOwnerDrawing(input: { tenantId: string; journalId: string; reason: string; actorId: string }) {
  const j = await prisma.journal.findFirst({ where: { id: input.journalId, tenantId: input.tenantId, sourceType: OWNER_DRAWING }, select: { id: true } });
  if (!j) throw new DomainError(404, "not_found", "Owner drawing not found.");
  return reverseJournal({ tenantId: input.tenantId, journalId: j.id, reason: input.reason, createdById: input.actorId });
}

/** Total drawn in a range (live journals only). */
export function drawingsTotal(rows: Array<{ amount: string; voided: unknown }>) {
  return moneyString(rows.filter((r) => !r.voided).reduce((s, r) => s.plus(money(r.amount)), money(0)));
}
