import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { DEFAULT_CHART, LEGACY_DEFAULT_NAMES, chartEntry } from "./chart";
import { postJournal, type PostedJournal, type Tx } from "./post";
import type { RuleOutput } from "./posting-rules";

/**
 * DM-003: seed the default chart for a tenant (idempotent: existing codes,
 * including renamed ones, are left alone) and post a rule's output. Q18: an
 * account still on a retired default name gets the current default name.
 */
export async function ensureChart(tx: Tx, tenantId: string): Promise<Map<string, string>> {
  const existing = await tx.ledgerAccount.findMany({ where: { tenantId }, select: { id: true, code: true, name: true } });
  for (const a of existing) {
    const current = chartEntry(a.code)?.name;
    if (current && a.name !== current && LEGACY_DEFAULT_NAMES[a.code]?.includes(a.name)) {
      await tx.ledgerAccount.updateMany({ where: { tenantId, id: a.id, name: a.name }, data: { name: current } });
    }
  }
  const have = new Set(existing.map((a) => a.code));
  const missing = DEFAULT_CHART.filter((a) => !have.has(a.code));
  if (missing.length) {
    await tx.ledgerAccount.createMany({
      data: missing.map((a) => ({ tenantId, code: a.code, name: a.name, type: a.type, subtype: a.subtype ?? null, isControl: a.isControl ?? false, isSystem: true })),
      skipDuplicates: true,
    });
    const all = await tx.ledgerAccount.findMany({ where: { tenantId }, select: { id: true, code: true } });
    return new Map(all.map((a) => [a.code, a.id]));
  }
  return new Map(existing.map((a) => [a.code, a.id]));
}

export type PostEventInput = { tenantId: string; businessDate: string; idempotencyKey: string; sourceId?: string | null; createdById?: string | null; description?: string };

/**
 * Post a posting rule's lines (codes → this tenant's accounts). Joins `tx`
 * when given. DM-009: once a tenant has cut over, events dated before the
 * cut-over return null without posting; the opening balances already hold them.
 */
export async function postEvent(rule: RuleOutput, input: PostEventInput, tx?: Tx): Promise<PostedJournal | null> {
  const run = async (t: Tx) => {
    if (rule.sourceType !== "OpeningBalance") {
      const tenant = await t.tenant.findUnique({ where: { id: input.tenantId }, select: { ledgerCutoverDate: true } });
      const cutover = tenant?.ledgerCutoverDate?.toISOString().slice(0, 10);
      if (cutover && input.businessDate < cutover) return null;
    }
    const ids = await ensureChart(t, input.tenantId);
    const lines = rule.lines.map(({ code, ...rest }) => {
      const accountId = ids.get(code);
      if (!accountId) throw new DomainError(400, "ledger_account_not_found", `Account ${code} is missing from the chart of accounts.`);
      return { ...rest, accountId };
    });
    return postJournal({ tenantId: input.tenantId, businessDate: input.businessDate, sourceType: rule.sourceType, sourceId: input.sourceId ?? null, description: input.description ?? rule.description, idempotencyKey: input.idempotencyKey, createdById: input.createdById ?? null, lines }, t);
  };
  return tx ? run(tx) : prisma.$transaction(run);
}
