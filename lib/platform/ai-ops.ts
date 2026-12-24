import { prisma } from "@/lib/db/client";
import { isFeatureEnabled } from "@/lib/ops/flags";
import { aiCreditsLimit } from "@/lib/tenant/entitlements";
import { aiGloballyEnabled } from "@/lib/ai/gateway";
import { aiModel } from "@/lib/ai/models";
import { DomainError } from "@/lib/api/domain-error";

/**
 * CON-013: console AI ops (todov1/22 §2.2): AI usage and cost per workspace,
 * per feature and per model over a window, with each workspace's plan credits
 * this month, its own AI settings and whether the console switch paused it.
 * Reads AiInteraction metering rows only (no prompts or answers are stored).
 * Platform context. Cost is micro-USD (lib/ai/models.ts).
 */
const DAY = 86_400_000;
export const AI_OPS_MAX_DAYS = 92;
/** The daily chart buckets metering rows in memory; past this many it is marked partial. */
const DAILY_ROW_CAP = 100_000;

export type AiOpsQuery = { days?: number; now?: Date };

const n = (v: number | null | undefined) => v ?? 0;
const micros = (v: bigint | null | undefined) => (v ?? BigInt(0)).toString();

function monthStart(now: Date) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function aiOpsOverview(q: AiOpsQuery = {}) {
  const now = q.now ?? new Date();
  const days = Math.min(Math.max(Math.trunc(q.days ?? 30), 1), AI_OPS_MAX_DAYS);
  const since = new Date(now.getTime() - days * DAY);
  const where = { createdAt: { gte: since } };
  const sums = { inputTokens: true, outputTokens: true, cacheReadTokens: true, cacheWriteTokens: true, costMicros: true, latencyMs: true } as const;

  const [totals, failedTotal, byTenantRaw, failedByTenant, byFeature, byModel, daily, monthCalls] = await Promise.all([
    prisma.aiInteraction.aggregate({ where, _count: { _all: true }, _sum: sums, _avg: { latencyMs: true } }),
    prisma.aiInteraction.count({ where: { ...where, ok: false } }),
    prisma.aiInteraction.groupBy({ by: ["tenantId"], where, _count: { _all: true }, _sum: sums, _max: { createdAt: true }, orderBy: { _sum: { costMicros: "desc" } }, take: 200 }),
    prisma.aiInteraction.groupBy({ by: ["tenantId"], where: { ...where, ok: false }, _count: { _all: true } }),
    prisma.aiInteraction.groupBy({ by: ["feature"], where, _count: { _all: true }, _sum: sums, orderBy: { _sum: { costMicros: "desc" } } }),
    prisma.aiInteraction.groupBy({ by: ["model"], where, _count: { _all: true }, _sum: sums, orderBy: { _sum: { costMicros: "desc" } } }),
    prisma.aiInteraction.findMany({ where, select: { createdAt: true, ok: true, costMicros: true }, orderBy: { createdAt: "asc" }, take: DAILY_ROW_CAP }),
    // Plan credits are counted per calendar month (TEN-001: one credit = one successful answer).
    prisma.aiInteraction.groupBy({ by: ["tenantId"], where: { ok: true, createdAt: { gte: monthStart(now) } }, _count: { _all: true } }),
  ]);

  const tenantIds = byTenantRaw.map((t) => t.tenantId);
  const [tenants, settings] = await Promise.all([
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true, status: true } }) : [],
    tenantIds.length ? prisma.tenantAiSettings.findMany({ where: { tenantId: { in: tenantIds } } }) : [],
  ]);
  const tMap = new Map(tenants.map((t) => [t.id, t]));
  const sMap = new Map(settings.map((s) => [s.tenantId, s]));
  const failMap = new Map(failedByTenant.map((f) => [f.tenantId, f._count._all]));
  const monthMap = new Map(monthCalls.map((m) => [m.tenantId, m._count._all]));

  const globalOn = await isFeatureEnabled(null, "ai");
  const byTenant = await Promise.all(
    byTenantRaw.map(async (t) => {
      const s = sMap.get(t.tenantId);
      const [limit, flagOn] = await Promise.all([aiCreditsLimit(t.tenantId), isFeatureEnabled(t.tenantId, "ai")]);
      const tenant = tMap.get(t.tenantId);
      return {
        tenant: { id: t.tenantId, name: tenant?.name ?? "Unknown workspace", slug: tenant?.slug ?? null, status: tenant?.status ?? null },
        calls: t._count._all,
        failed: failMap.get(t.tenantId) ?? 0,
        inputTokens: n(t._sum.inputTokens),
        outputTokens: n(t._sum.outputTokens),
        cacheReadTokens: n(t._sum.cacheReadTokens),
        costMicros: micros(t._sum.costMicros),
        lastCallAt: t._max.createdAt?.toISOString() ?? null,
        credits: { used: monthMap.get(t.tenantId) ?? 0, limit },
        settings: s ? { enabled: s.enabled, consented: !!s.consentAt, monthlyBudgetMicros: s.monthlyBudgetMicros.toString() } : { enabled: false, consented: false, monthlyBudgetMicros: null },
        paused: !flagOn,
      };
    }),
  );

  const calls = totals._count._all;
  return {
    window: { days, since: since.toISOString(), until: now.toISOString() },
    status: { globallyConfigured: aiGloballyEnabled(), consoleSwitchOn: globalOn, model: aiModel() },
    totals: {
      calls,
      failed: failedTotal,
      errorRate: calls ? failedTotal / calls : 0,
      inputTokens: n(totals._sum.inputTokens),
      outputTokens: n(totals._sum.outputTokens),
      cacheReadTokens: n(totals._sum.cacheReadTokens),
      cacheWriteTokens: n(totals._sum.cacheWriteTokens),
      costMicros: micros(totals._sum.costMicros),
      avgLatencyMs: Math.round(totals._avg.latencyMs ?? 0),
      tenants: byTenantRaw.length,
    },
    byTenant,
    byFeature: byFeature.map((f) => ({ feature: f.feature, calls: f._count._all, inputTokens: n(f._sum.inputTokens), outputTokens: n(f._sum.outputTokens), costMicros: micros(f._sum.costMicros) })),
    byModel: byModel.map((m) => ({ model: m.model, calls: m._count._all, inputTokens: n(m._sum.inputTokens), outputTokens: n(m._sum.outputTokens), costMicros: micros(m._sum.costMicros) })),
    daily: bucketDaily(daily),
    dailyPartial: daily.length >= DAILY_ROW_CAP,
  };
}

export type AiOpsOverview = Awaited<ReturnType<typeof aiOpsOverview>>;

/** Calls, failures and cost per UTC day. */
export function bucketDaily(rows: ReadonlyArray<{ createdAt: Date; ok: boolean; costMicros: bigint }>) {
  const days = new Map<string, { day: string; calls: number; failed: number; cost: bigint }>();
  for (const r of rows) {
    const day = r.createdAt.toISOString().slice(0, 10);
    const d = days.get(day) ?? { day, calls: 0, failed: 0, cost: BigInt(0) };
    d.calls++;
    if (!r.ok) d.failed++;
    d.cost += r.costMicros;
    days.set(day, d);
  }
  return [...days.values()].sort((a, b) => a.day.localeCompare(b.day)).map((d) => ({ day: d.day, calls: d.calls, failed: d.failed, costMicros: d.cost.toString() }));
}

/**
 * CON-013 (follow-up): console staff set one workspace's monthly AI budget
 * (the same cap the owner sets on the AI settings page; the gateway stops at
 * it). Creates the settings row when the workspace never opened AI settings;
 * AI stays off until the owner accepts the data notice and turns it on.
 * Platform context. Returns the old and new budget for the audit row.
 */
export async function setWorkspaceAiBudget(tenantId: string, monthlyBudgetUsd: number) {
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId }, select: { id: true, name: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const before = await prisma.tenantAiSettings.findFirst({ where: { tenantId }, select: { monthlyBudgetMicros: true } });
  const monthlyBudgetMicros = BigInt(Math.round(monthlyBudgetUsd * 1_000_000));
  await prisma.tenantAiSettings.upsert({ where: { tenantId }, create: { tenantId, monthlyBudgetMicros }, update: { monthlyBudgetMicros } });
  return {
    tenant,
    beforeUsd: before ? Number(before.monthlyBudgetMicros) / 1_000_000 : null,
    afterUsd: Number(monthlyBudgetMicros) / 1_000_000,
  };
}
