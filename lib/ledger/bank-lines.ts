import { prisma } from "@/lib/db/client";
import { ledgerSourcesRepo } from "@/lib/db/repositories/ledger-sources";
import { logger } from "@/lib/logger";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, fromDbDate } from "@/lib/shared/time";
import { money, moneyString } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal } from "./post";
import { BANK_LINE_CATEGORIES, bankLineExplained, type BankLineCategory } from "./posting-rules";

/**
 * FIN-007: a statement line explained as a bank charge, interest or money
 * to or from the owner has no other record in the books, so the explanation
 * posts it (rule `bankLineExplained`). "Other" explanations post nothing:
 * they are things already in the books some other way.
 *
 * Like the POS settlement sync, the ledger is made to match the line as it
 * is now: an explained, postable line has exactly one live journal, keyed by
 * when it was explained (so an undo and a new explanation post afresh); any
 * other line has none (an undo reverses it, dated today).
 */
export const POSTED_BANK_LINE_CATEGORIES = BANK_LINE_CATEGORIES.filter((c): c is Exclude<BankLineCategory, "OTHER"> => c !== "OTHER");

export function bankLineCategoryOf(detail: unknown): BankLineCategory | null {
  const c = (detail as { category?: unknown } | null)?.category;
  return typeof c === "string" && (BANK_LINE_CATEGORIES as readonly string[]).includes(c) ? (c as BankLineCategory) : null;
}

export async function syncExplainedBankLine(lineId: string) {
  const line = await ledgerSourcesRepo().bankStatementLine(lineId);
  if (!line) return { posted: null as string | null, reversed: 0 };
  const live = await prisma.journal.findMany({
    where: { tenantId: line.tenantId, sourceType: "BankStatementLine", sourceId: line.id, status: "POSTED", reversalOfId: null },
    select: { id: true, idempotencyKey: true },
  });
  const category = bankLineCategoryOf(line.matchDetail);
  const postable = line.status === "MATCHED" && line.matchKind === "OTHER" && category && category !== "OTHER" && line.matchedAt;
  const wanted = postable ? `bank-line:${line.id}:${line.matchedAt!.getTime()}` : null;

  let reversed = 0;
  if (live.some((j) => j.idempotencyKey !== wanted)) {
    const policy = await getTenantPolicy(line.tenantId);
    for (const j of live) {
      if (j.idempotencyKey === wanted) continue;
      await reverseJournal({ tenantId: line.tenantId, journalId: j.id, reason: "Bank line explanation undone", businessDate: businessDateOf(new Date(), policy.timezone) });
      reversed++;
    }
  }
  if (!wanted) return { posted: null, reversed };
  const existing = live.find((j) => j.idempotencyKey === wanted);
  if (existing) return { posted: existing.id, reversed };

  const amount = money(String(line.amount));
  if (amount.isZero()) return { posted: null, reversed };
  const memo = (line.note || line.description).slice(0, 200);
  const posted = await postEvent(
    bankLineExplained({ category: category as Exclude<BankLineCategory, "OTHER">, amount: moneyString(amount), memo }),
    { tenantId: line.tenantId, businessDate: fromDbDate(line.valueDate), idempotencyKey: wanted, sourceId: line.id, createdById: line.matchedById },
  );
  return { posted: posted?.id ?? null, reversed };
}

/** After an explanation or an undo: post (or reverse), but never fail the reconciliation over it (`npm run ledger:sync` catches up). */
export async function postExplainedBankLineQuietly(lineId: string) {
  try {
    await syncExplainedBankLine(lineId);
  } catch (err) {
    logger.error({ err, lineId }, "ledger_bank_line_post_failed");
  }
}
