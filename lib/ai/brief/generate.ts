import { prisma } from "@/lib/db/client";
import { enqueue, toJsonPayload } from "@/lib/outbox";
import { runStructured, tenantAiStatus, type AiClient } from "@/lib/ai/gateway";
import { projectAiFacts } from "@/lib/read-models/ai-facts";
import { ungroundedNumbers } from "./grounding";
import { BriefNarrativeSchema, MORNING_BRIEF_PROMPT, type BriefNarrative } from "./prompt";
import { templateBrief } from "./template";

export const BRIEF_KIND = "morning_brief";
export const BRIEF_READY_EVENT = "brief.ready";

export type BriefOutcome = { tenantId: string; status: "skipped_no_activity" | "exists" | "ai" | "template"; reason?: string };

/**
 * AX-1: build facts → (AI narrative if allowed and grounded) or template →
 * store AiInsight → queue the owner e-mail when the tenant asked for it.
 * Idempotent per tenant + date. Platform context.
 */
export async function generateMorningBrief(tenantId: string, forDate: string, opts: { client?: AiClient; force?: boolean } = {}): Promise<BriefOutcome> {
  if (!opts.force) {
    const existing = await prisma.aiInsight.findUnique({ where: { tenantId_kind_forDate_audience: { tenantId, kind: BRIEF_KIND, forDate, audience: "owner" } }, select: { id: true } });
    if (existing) return { tenantId, status: "exists" };
  }
  // DM-008: the facts are projected into ai_facts_daily first; the brief narrates exactly what is stored.
  const facts = await projectAiFacts(tenantId, forDate);
  if (!facts || !facts.hasActivity) return { tenantId, status: "skipped_no_activity" };

  let narrative: BriefNarrative = templateBrief(facts);
  let source: "ai" | "template" = "template";
  let reason: string | undefined;
  const ai = await runStructured({
    tenantId,
    feature: "morning_brief",
    promptVersion: `${MORNING_BRIEF_PROMPT.id}@${MORNING_BRIEF_PROMPT.version}`,
    system: MORNING_BRIEF_PROMPT.system,
    user: `FACTS:\n${JSON.stringify(facts)}`,
    schema: BriefNarrativeSchema,
    effort: "low",
    maxTokens: 4000,
    client: opts.client,
  });
  if (ai.ok) {
    const trimmed = { headline: ai.data.headline, highlights: ai.data.highlights.slice(0, 3), watchouts: ai.data.watchouts.slice(0, 3), actions: ai.data.actions.slice(0, 3) };
    const bad = ungroundedNumbers(trimmed, facts);
    if (bad.length) reason = `ungrounded:${bad.slice(0, 5).join("|")}`;
    else {
      narrative = trimmed;
      source = "ai";
    }
  } else reason = ai.reason;

  const settings = await tenantAiStatus(tenantId);
  await prisma.$transaction(async (tx) => {
    await tx.aiInsight.upsert({
      where: { tenantId_kind_forDate_audience: { tenantId, kind: BRIEF_KIND, forDate, audience: "owner" } },
      create: { tenantId, kind: BRIEF_KIND, forDate, audience: "owner", factsJson: toJsonPayload(facts), narrative: toJsonPayload(narrative), source },
      update: { factsJson: toJsonPayload(facts), narrative: toJsonPayload(narrative), source },
    });
    if (settings.settings?.briefEmail) {
      await enqueue(tx, { type: BRIEF_READY_EVENT, tenantId, aggregateType: "Tenant", aggregateId: tenantId, payload: { forDate }, dedupeKey: `brief:${tenantId}:${forDate}` });
    }
  });
  return { tenantId, status: source, reason };
}

/** Worker job: yesterday's brief for every active tenant. */
export async function generateAllBriefs(forDate: string, opts: { client?: AiClient } = {}) {
  const tenants = await prisma.tenant.findMany({ where: { status: "ACTIVE" }, select: { id: true } });
  const counts: Record<string, number> = {};
  for (const t of tenants) {
    try {
      const r = await generateMorningBrief(t.id, forDate, opts);
      counts[r.status] = (counts[r.status] ?? 0) + 1;
    } catch {
      counts.error = (counts.error ?? 0) + 1;
    }
  }
  return { forDate, tenants: tenants.length, ...counts };
}
