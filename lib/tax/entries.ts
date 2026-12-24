import type { TaxDirection, TaxKind } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { ledgerSourcesRepo } from "@/lib/db/repositories/ledger-sources";
import { logger } from "@/lib/logger";
import { postEvent } from "@/lib/ledger/events";
import { reverseJournal, type Tx } from "@/lib/ledger/post";
import { clientWhtWithheld, invoiceVat, supplierWhtWithheld, type RuleOutput } from "@/lib/ledger/posting-rules";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { moneyString, type DecimalInput } from "@/lib/shared/money";

/**
 * FIN-011: one row per tax amount on a business event. The row is written in
 * the event's own transaction; the journal is posted after it commits (a
 * ledger problem never undoes the invoice or payment, and `syncTaxEntry`
 * can be run again: the journal is idempotent per entry).
 *
 *   ClientInvoice   · VAT · OUTPUT       Dr 1200 / Cr 2200
 *   ClientPayment   · WHT · WHT_CREDIT   Dr 1230 / Cr 1100
 *   SupplierPayment · WHT · WHT_PAYABLE  Dr 1400 / Cr 2210
 *   ClientInvoiceAdjustment · VAT · OUTPUT (negative): Q2 VAT taken back on
 *     a write-off or credit note when the tenant policy reverses VAT. It has
 *     no journal of its own: the adjustment's journal carries Dr 2200.
 */
export type TaxSource = "ClientInvoice" | "ClientPayment" | "SupplierPayment" | "ClientInvoiceAdjustment";

export type TaxEntryInput = {
  tenantId: string;
  kind: TaxKind;
  direction: TaxDirection;
  sourceType: TaxSource;
  sourceId: string;
  sourceLabel?: string | null;
  partyType?: string | null;
  partyId?: string | null;
  partyName?: string | null;
  itemCode?: string | null;
  baseAmount: DecimalInput;
  ratePercent?: DecimalInput | null;
  taxAmount: DecimalInput;
  businessDate: BusinessDate;
  taxRuleId?: string | null;
  createdById?: string | null;
};

/** Write (or return the existing) entry for this source; call inside the event's transaction. */
export async function recordTaxEntry(tx: Tx, e: TaxEntryInput) {
  const key = { tenantId: e.tenantId, sourceType: e.sourceType, sourceId: e.sourceId, kind: e.kind, direction: e.direction };
  const existing = await tx.taxEntry.findFirst({ where: key, select: { id: true } });
  if (existing) return existing;
  return tx.taxEntry.create({
    data: {
      ...key,
      sourceLabel: e.sourceLabel ?? null,
      partyType: e.partyType ?? null,
      partyId: e.partyId ?? null,
      partyName: e.partyName?.slice(0, 200) ?? null,
      itemCode: e.itemCode ?? null,
      baseAmount: moneyString(e.baseAmount),
      ratePercent: e.ratePercent == null ? null : String(e.ratePercent),
      taxAmount: moneyString(e.taxAmount),
      businessDate: toDbDate(e.businessDate),
      period: e.businessDate.slice(0, 7),
      taxRuleId: e.taxRuleId ?? null,
      createdById: e.createdById ?? null,
    },
    select: { id: true },
  });
}

function ruleFor(e: { sourceType: string; kind: TaxKind; direction: TaxDirection; taxAmount: DecimalInput; partyId: string | null; sourceId: string; sourceLabel: string | null }): RuleOutput | null {
  const memo = e.sourceLabel ?? null;
  if (e.sourceType === "ClientInvoice" && e.kind === "VAT" && e.direction === "OUTPUT" && e.partyId) return invoiceVat({ amount: e.taxAmount, clientId: e.partyId, memo });
  if (e.sourceType === "ClientPayment" && e.kind === "WHT" && e.direction === "WHT_CREDIT" && e.partyId) return clientWhtWithheld({ amount: e.taxAmount, clientId: e.partyId, memo });
  if (e.sourceType === "SupplierPayment" && e.kind === "WHT" && e.direction === "WHT_PAYABLE" && e.partyId) return supplierWhtWithheld({ amount: e.taxAmount, supplierId: e.partyId, memo });
  return null;
}

/** Post the entry's journal (idempotent) and remember it on the entry. */
export async function syncTaxEntry(entryId: string) {
  const e = await ledgerSourcesRepo().taxEntry(entryId);
  if (!e || e.voidedAt) return null;
  const rule = ruleFor({ ...e, taxAmount: e.taxAmount.toString() });
  if (!rule) return null;
  const posted = await postEvent(rule, {
    tenantId: e.tenantId,
    businessDate: e.businessDate.toISOString().slice(0, 10),
    idempotencyKey: `tax:${e.id}`,
    sourceId: e.sourceId,
    createdById: e.createdById,
  });
  if (posted && e.journalId !== posted.id) await prisma.taxEntry.update({ where: { id: e.id }, data: { journalId: posted.id } });
  return posted;
}

export async function postTaxEntryQuietly(entryId: string | null | undefined) {
  if (!entryId) return;
  try {
    await syncTaxEntry(entryId);
  } catch (err) {
    logger.error({ err, entryId }, "ledger_tax_post_failed");
  }
}

/**
 * The source was cancelled: the entry leaves the report and its journal is
 * reversed (dated today, so a closed month is corrected in an open one).
 * Returns the voided entries' tax so callers can undo balances they changed.
 */
export async function voidTaxEntries(tx: Tx, q: { tenantId: string; sourceType: TaxSource; sourceId: string }) {
  const live = await tx.taxEntry.findMany({ where: { ...q, voidedAt: null }, select: { id: true, taxAmount: true, journalId: true } });
  if (!live.length) return [];
  await tx.taxEntry.updateMany({ where: { id: { in: live.map((e) => e.id) } }, data: { voidedAt: new Date() } });
  return live.map((e) => ({ id: e.id, taxAmount: e.taxAmount.toString(), journalId: e.journalId }));
}

/** After a void commits: reverse the journals that were posted. Never throws. */
export async function reverseTaxJournalsQuietly(tenantId: string, voided: { id: string; journalId: string | null }[], reason: string, actorId?: string | null) {
  if (!voided.length) return;
  const policy = await getTenantPolicy(tenantId).catch(() => null);
  for (const v of voided) {
    try {
      const journal = v.journalId
        ? { id: v.journalId }
        : await prisma.journal.findFirst({ where: { tenantId, idempotencyKey: `tax:${v.id}`, status: "POSTED" }, select: { id: true } });
      if (!journal) continue;
      await reverseJournal({ tenantId, journalId: journal.id, reason: reason.slice(0, 500), createdById: actorId ?? null, businessDate: businessDateOf(new Date(), policy?.timezone) });
    } catch (err) {
      logger.error({ err, entryId: v.id }, "ledger_tax_reverse_failed");
    }
  }
}
