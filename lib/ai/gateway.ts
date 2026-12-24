import Anthropic from "@anthropic-ai/sdk";
import { betaStandardSchemaOutputFormat } from "@anthropic-ai/sdk/helpers/beta/standard-schema";
import type { StandardSchemaV1 } from "@anthropic-ai/sdk/lib/standard-schema";
import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { isFeatureEnabled } from "@/lib/ops/flags";
import { aiCreditsLimit } from "@/lib/tenant/entitlements";
import { aiModel, costMicros } from "./models";

/**
 * AI-001/002 gateway: the only way to call a model.
 *  1. global kill switch (AI_ENABLED=true and ANTHROPIC_API_KEY set), and the
 *     console kill switch "ai" (CON-011: global or per tenant)
 *  2. tenant opt-in (owner enabled + accepted the data notice)
 *  3. monthly budget (sum of metered cost), and the plan's AI credits
 *     (TEN-001: one credit = one successful answer this month)
 *  4. call: structured output, adaptive thinking (always on for the default
 *     model; depth via effort), server-side refusal fallbacks
 *  5. metering row in AiInteraction (no prompt or answer text stored)
 * Rule: AI is an accelerator, never a dependency — callers must have a
 * non-AI path for every `{ ok: false }`.
 */
export type Effort = "low" | "medium" | "high" | "xhigh" | "max";
export type AiClient = { beta: { messages: { parse: Anthropic["beta"]["messages"]["parse"] } } };

export function aiGloballyEnabled(): boolean {
  return process.env.AI_ENABLED === "true" && !!process.env.ANTHROPIC_API_KEY;
}

let defaultClient: Anthropic | null = null;
function client(): AiClient {
  // Server-side key from the deployment's secret store (Dokploy env).
  defaultClient ??= new Anthropic({ maxRetries: 2, timeout: 120_000 });
  return defaultClient;
}

function monthStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function tenantAiStatus(tenantId: string, now = new Date()) {
  const settings = await prisma.tenantAiSettings.findUnique({ where: { tenantId } });
  const spent = await prisma.aiInteraction.aggregate({ where: { tenantId, createdAt: { gte: monthStart(now) } }, _sum: { costMicros: true } });
  const spentMicros = spent._sum.costMicros ?? BigInt(0);
  const budgetMicros = settings?.monthlyBudgetMicros ?? BigInt(20_000_000);
  const creditLimit = await aiCreditsLimit(tenantId);
  const creditsUsed = creditLimit === null ? 0 : await prisma.aiInteraction.count({ where: { tenantId, ok: true, createdAt: { gte: monthStart(now) } } });
  const tenantReason = !settings?.enabled
    ? "tenant_off"
    : !settings.consentAt
      ? "no_consent"
      : spentMicros >= budgetMicros
        ? "budget_exhausted"
        : creditLimit !== null && creditsUsed >= creditLimit
          ? "plan_credits_exhausted"
          : null;
  // CON-011: the console switch stops every call, including test clients.
  const paused = !(await isFeatureEnabled(null, "ai")) ? "ai_disabled" : !(await isFeatureEnabled(tenantId, "ai")) ? "ai_paused" : null;
  const reason = paused ?? (aiGloballyEnabled() ? tenantReason : "ai_disabled");
  return { allowed: reason === null, reason, tenantReason: paused ?? tenantReason, spentMicros, budgetMicros, settings, credits: { limit: creditLimit, used: creditsUsed } };
}

export type StructuredCall<S extends StandardSchemaV1> = {
  tenantId: string;
  userId?: string | null;
  feature: string;
  promptVersion: string;
  system: string;
  user: string;
  schema: S;
  effort: Effort;
  maxTokens?: number;
  client?: AiClient;
};

export type StructuredResult<T> = { ok: true; data: T; model: string } | { ok: false; reason: string };

export async function runStructured<S extends StandardSchemaV1>(call: StructuredCall<S>): Promise<StructuredResult<StandardSchemaV1.InferOutput<S>>> {
  const status = await tenantAiStatus(call.tenantId);
  // An injected client (tests) bypasses only the global key/kill switch — never the tenant opt-in or budget.
  const blocked = call.client ? status.tenantReason : status.reason;
  if (blocked) return { ok: false, reason: blocked };

  const model = aiModel();
  const started = Date.now();
  let usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  let served = model;
  let stopReason: string | null = null;
  try {
    const res = await (call.client ?? client()).beta.messages.parse({
      model,
      max_tokens: call.maxTokens ?? 4000,
      // A policy decline is re-run server-side on Anthropic's recommended fallback model.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: call.effort, format: betaStandardSchemaOutputFormat(call.schema) },
      // Frozen per prompt version → cacheable prefix; volatile facts go in the user turn.
      system: [{ type: "text", text: call.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: call.user }],
    });
    served = res.model ?? model;
    stopReason = res.stop_reason ?? null;
    usage = {
      input: res.usage?.input_tokens ?? 0,
      output: res.usage?.output_tokens ?? 0,
      cacheRead: res.usage?.cache_read_input_tokens ?? 0,
      cacheWrite: res.usage?.cache_creation_input_tokens ?? 0,
    };
    if (stopReason === "refusal") throw new AiCallError("refused");
    if (stopReason === "max_tokens") throw new AiCallError("truncated");
    if (res.parsed_output == null) throw new AiCallError("unparseable");
    await meter(call, served, usage, Date.now() - started, stopReason, true, null);
    return { ok: true, data: res.parsed_output as StandardSchemaV1.InferOutput<S>, model: served };
  } catch (err) {
    const reason = err instanceof AiCallError ? err.message : err instanceof Anthropic.APIError ? `api_${err.status ?? "error"}` : "call_failed";
    logger.warn({ err: err instanceof AiCallError ? undefined : err, feature: call.feature, tenantId: call.tenantId, reason }, "ai_call_failed");
    await meter(call, served, usage, Date.now() - started, stopReason, false, reason);
    return { ok: false, reason };
  }
}

class AiCallError extends Error {}

async function meter(
  call: { tenantId: string; userId?: string | null; feature: string; promptVersion: string },
  model: string,
  u: { input: number; output: number; cacheRead: number; cacheWrite: number },
  latencyMs: number,
  stopReason: string | null,
  ok: boolean,
  error: string | null,
) {
  try {
    await prisma.aiInteraction.create({
      data: {
        tenantId: call.tenantId,
        userId: call.userId ?? null,
        feature: call.feature,
        promptVersion: call.promptVersion,
        model,
        inputTokens: u.input,
        outputTokens: u.output,
        cacheReadTokens: u.cacheRead,
        cacheWriteTokens: u.cacheWrite,
        costMicros: costMicros(model, u),
        latencyMs,
        stopReason,
        ok,
        error,
      },
    });
  } catch (err) {
    logger.error({ err }, "ai_metering_failed");
  }
}
