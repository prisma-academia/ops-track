import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { buildBriefFacts, type BriefFacts } from "@/lib/ai/brief/facts";

/**
 * DM-008: `ai_facts_daily`, tenant × business date. The Morning Brief (and
 * anything else that narrates a day) reads its numbers from here, so every
 * reader sees the same pre-computed facts (`12`: AI is given facts, never
 * raw tables). Idempotent: a projection replaces the day's row.
 * Worker-safe: no next/* imports.
 */

const toDate = (d: string) => new Date(`${d}T00:00:00Z`);

/** Compute and store the facts for one tenant and day. Returns the facts (null if the tenant is gone). */
export async function projectAiFacts(tenantId: string, forDate: string): Promise<BriefFacts | null> {
  const facts = await buildBriefFacts(tenantId, forDate);
  if (!facts) {
    await prisma.aiFactsDaily.deleteMany({ where: { tenantId, businessDate: toDate(forDate) } });
    return null;
  }
  const data = { facts: JSON.parse(JSON.stringify(facts)) as Prisma.InputJsonValue, hasActivity: facts.hasActivity, computedAt: new Date() };
  await prisma.aiFactsDaily.upsert({
    where: { tenantId_businessDate: { tenantId, businessDate: toDate(forDate) } },
    create: { tenantId, businessDate: toDate(forDate), ...data },
    update: data,
  });
  return facts;
}

/** The stored facts for a day, or null when not projected yet. */
export async function readAiFacts(tenantId: string, forDate: string): Promise<BriefFacts | null> {
  const row = await prisma.aiFactsDaily.findUnique({ where: { tenantId_businessDate: { tenantId, businessDate: toDate(forDate) } }, select: { facts: true } });
  return row ? (row.facts as unknown as BriefFacts) : null;
}

/** Rebuild for a tenant (or every active tenant) over a date range (inclusive, at most 400 days). */
export async function rebuildAiFacts(opts: { tenantId?: string; from: string; to: string }) {
  const tenants = opts.tenantId ? [{ id: opts.tenantId }] : await prisma.tenant.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
  const days: string[] = [];
  for (let d = toDate(opts.from); d <= toDate(opts.to) && days.length < 400; d = new Date(d.getTime() + 86_400_000)) days.push(d.toISOString().slice(0, 10));
  let rows = 0;
  for (const t of tenants) for (const day of days) if (await projectAiFacts(t.id, day)) rows += 1;
  return { tenants: tenants.length, days: days.length, rows };
}
