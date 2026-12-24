import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import type { TaxKind } from "@/lib/generated/prisma/client";
import { postEvent } from "@/lib/ledger/events";
import { reverseJournal } from "@/lib/ledger/post";
import { taxRemitted } from "@/lib/ledger/posting-rules";
import { assertPeriodOpen } from "@/lib/finance/periods";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, fromDbDate, parseBusinessDate, toDbDate } from "@/lib/shared/time";
import { moneyString, sumMoney } from "@/lib/shared/money";

/**
 * FIN-011: VAT and WHT paid over to NRS. A remittance is recorded against
 * the month it covers and posts Dr VAT output 2200 (or WHT payable 2210) /
 * Cr bank 1100 (cash 1000), key `tax-remittance:<id>`, dated the day it was
 * paid. The tax report then shows, per month, what was charged or withheld,
 * what was paid over and what is still owed. A wrong one is voided with a
 * reason: its journal is reversed and the report leaves it out.
 *
 * VAT: VAT charged on sales (no input VAT is tracked yet). WHT: what the
 * business withheld from suppliers. WHT clients withheld from us (1230) is
 * claimed against our own tax, not remitted, so it has no remittance.
 */
export type RemittanceInput = {
  kind: TaxKind;
  period: string;
  amount: number;
  paidOn: string;
  paidFrom: "cash" | "bank";
  reference?: string | null;
  note?: string | null;
};

const r2 = (n: number) => Math.round(n * 100) / 100;

function viewOf(r: { id: string; kind: TaxKind; period: string; amount: unknown; paidOn: Date; paidFrom: string; reference: string | null; note: string | null; journalId: string | null; voidedAt: Date | null; voidReason: string | null; createdAt: Date }) {
  return {
    id: r.id, kind: r.kind, period: r.period, amount: moneyString(String(r.amount)), paidOn: fromDbDate(r.paidOn), paidFrom: r.paidFrom === "cash" ? ("cash" as const) : ("bank" as const),
    reference: r.reference, note: r.note, posted: Boolean(r.journalId), voidedAt: r.voidedAt?.toISOString() ?? null, voidReason: r.voidReason, createdAt: r.createdAt.toISOString(),
  };
}

export type RemittanceView = ReturnType<typeof viewOf>;

/** Remittances covering a month (voided ones included, marked). */
export async function remittancesFor(tenantId: string, period: string) {
  const rows = await prisma.taxRemittance.findMany({ where: { tenantId, period }, orderBy: [{ paidOn: "asc" }, { createdAt: "asc" }], take: 500 });
  return rows.map(viewOf);
}

/** Paid over for a month, per kind (live remittances only). */
export function remittedTotals(rows: RemittanceView[]) {
  const live = rows.filter((r) => !r.voidedAt);
  return {
    vat: moneyString(sumMoney(live.filter((r) => r.kind === "VAT").map((r) => r.amount))),
    wht: moneyString(sumMoney(live.filter((r) => r.kind === "WHT").map((r) => r.amount))),
  };
}

/** Post (or re-post) the remittance's journal and remember it. Idempotent. */
export async function syncRemittance(tenantId: string, id: string) {
  const r = await prisma.taxRemittance.findFirst({ where: { id, tenantId } });
  if (!r || r.voidedAt || r.journalId) return r?.journalId ?? null;
  const journal = await postEvent(
    taxRemitted({ kind: r.kind, amount: String(r.amount), paidFrom: r.paidFrom === "cash" ? "cash" : "bank", memo: [`${r.kind} for ${r.period}`, r.reference].filter(Boolean).join(" · ").slice(0, 200) }),
    { tenantId, businessDate: fromDbDate(r.paidOn), idempotencyKey: `tax-remittance:${r.id}`, sourceId: r.id, createdById: r.createdById, description: `${r.kind === "VAT" ? "VAT" : "WHT"} for ${r.period} paid to NRS` },
  );
  if (journal) await prisma.taxRemittance.updateMany({ where: { id: r.id, tenantId }, data: { journalId: journal.id } });
  return journal?.id ?? null;
}

export async function recordRemittance(tenantId: string, actorId: string, input: RemittanceInput, now = new Date()) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.period)) throw new DomainError(400, "validation_error", "The period is a month, YYYY-MM.");
  const amount = r2(input.amount);
  if (!(amount > 0)) throw new DomainError(400, "validation_error", "Enter the amount paid.");
  const paidOn = parseBusinessDate(input.paidOn);
  if (!paidOn) throw new DomainError(400, "validation_error", "The payment date is a day, YYYY-MM-DD.");
  const policy = await getTenantPolicy(tenantId, now);
  if (paidOn > businessDateOf(now, policy.timezone)) throw new DomainError(400, "validation_error", "The payment date can't be in the future.");
  if (input.period > paidOn.slice(0, 7)) throw new DomainError(400, "tax_remittance_invalid", "A payment can't cover a month after the day it was made.");
  await assertPeriodOpen(tenantId, paidOn);
  const row = await prisma.taxRemittance.create({
    data: {
      tenantId, kind: input.kind, period: input.period, amount, paidOn: toDbDate(paidOn), paidFrom: input.paidFrom,
      reference: input.reference?.trim() || null, note: input.note?.trim() || null, createdById: actorId,
    },
  });
  try {
    await syncRemittance(tenantId, row.id);
  } catch (err) {
    // The remittance is recorded; `npm run ledger:sync` posts it later.
    logger.error({ err, remittanceId: row.id }, "ledger_tax_remittance_post_failed");
  }
  const saved = await prisma.taxRemittance.findFirst({ where: { id: row.id, tenantId } });
  return viewOf(saved ?? row);
}

export async function voidRemittance(tenantId: string, actorId: string, id: string, reason: string, now = new Date()) {
  const why = reason.trim();
  if (why.length < 3) throw new DomainError(400, "reason_required", "Say why this remittance is wrong.");
  const r = await prisma.taxRemittance.findFirst({ where: { id, tenantId } });
  if (!r) throw new DomainError(404, "not_found", "Remittance not found.");
  if (r.voidedAt) throw new DomainError(409, "tax_remittance_voided", "This remittance is already voided.");
  const res = await prisma.taxRemittance.updateMany({ where: { id: r.id, tenantId, voidedAt: null }, data: { voidedAt: now, voidReason: why.slice(0, 300), voidedById: actorId } });
  if (!res.count) throw new DomainError(409, "tax_remittance_voided", "This remittance is already voided.");
  if (r.journalId) {
    const live = await prisma.journal.findFirst({ where: { id: r.journalId, tenantId, status: "POSTED", reversedBy: { is: null } }, select: { id: true } });
    if (live) await reverseJournal({ tenantId, journalId: live.id, reason: `Remittance voided: ${why}`.slice(0, 300), createdById: actorId, now });
  }
  const saved = await prisma.taxRemittance.findFirst({ where: { id: r.id, tenantId } });
  return viewOf(saved ?? r);
}
