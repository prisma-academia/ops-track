import { prisma } from "@/lib/db/client";
import { moneyString, toDecimal } from "@/lib/shared/money";
import { postEvent } from "./events";
import { reverseJournal, type PostedJournal } from "./post";
import type { RuleOutput } from "./posting-rules";

/**
 * DM-003: make the ledger hold exactly one live journal for a business fact
 * (or none), whatever order the events arrive in and however often it runs.
 *
 * The fact has a base idempotency key (`trip-lifted:<tripId>`). The first
 * posting uses the base key itself; a correction (the figures changed, or
 * the fact came back after being undone) reverses the live journal and posts
 * `<base>:<n>`, because a key is never reused. Journals are compared by
 * their lines (account code, debit, credit), not by date or wording.
 */
export type KeyedWant = { rule: RuleOutput; businessDate: string; sourceId?: string | null; createdById?: string | null; description?: string };

const keyWhere = (base: string) => ({ OR: [{ idempotencyKey: base }, { idempotencyKey: { startsWith: `${base}:` } }] });

const sig = (lines: { code: string; debit?: unknown; credit?: unknown }[]) =>
  lines.map((l) => `${l.code}|${moneyString(toDecimal(String(l.debit ?? 0)))}|${moneyString(toDecimal(String(l.credit ?? 0)))}`).sort().join(";");

export async function syncKeyedJournal(
  tenantId: string,
  base: string,
  want: KeyedWant | null,
  opts: { reason: string; keepLive?: boolean },
): Promise<{ posted: PostedJournal | null; reversed: number; kept: boolean }> {
  const wanted = want && want.rule.lines.length ? want : null;
  const live = await prisma.journal.findMany({
    where: { tenantId, status: "POSTED", reversalOfId: null, ...keyWhere(base) },
    select: { id: true, lines: { select: { debit: true, credit: true, account: { select: { code: true } } } } },
    orderBy: { number: "asc" },
  });
  const target = wanted ? sig(wanted.rule.lines) : null;
  const keep = wanted ? live.find((j) => opts.keepLive || sig(j.lines.map((l) => ({ code: l.account.code, debit: l.debit, credit: l.credit }))) === target) : undefined;
  let reversed = 0;
  for (const j of live) {
    if (j.id === keep?.id) continue;
    await reverseJournal({ tenantId, journalId: j.id, reason: opts.reason });
    reversed++;
  }
  if (!wanted || keep) return { posted: null, reversed, kept: !!keep };
  const used = await prisma.journal.count({ where: { tenantId, reversalOfId: null, ...keyWhere(base) } });
  const posted = await postEvent(wanted.rule, {
    tenantId,
    businessDate: wanted.businessDate,
    idempotencyKey: used === 0 ? base : `${base}:${used + 1}`,
    sourceId: wanted.sourceId ?? null,
    createdById: wanted.createdById ?? null,
    description: wanted.description,
  });
  return { posted, reversed, kept: false };
}

/** Live journals whose key starts with `prefix` and that point at `sourceId` (to undo facts that are gone). */
export async function liveKeysFor(tenantId: string, prefix: string, sourceId: string) {
  const rows = await prisma.journal.findMany({
    where: { tenantId, sourceId, status: "POSTED", reversalOfId: null, idempotencyKey: { startsWith: prefix } },
    select: { idempotencyKey: true },
  });
  return rows.map((r) => r.idempotencyKey);
}
