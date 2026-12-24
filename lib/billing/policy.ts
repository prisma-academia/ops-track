import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { billingConfigFromEnv, type BillingConfig } from "./lifecycle";

/**
 * Billing policy, managed in the console (Billing → Trial & grace rules).
 * Env vars (BILLING_TRIAL_DAYS, BILLING_GRACE_DAYS, …) are only the defaults
 * used until staff save a policy. Cached per process for 30 s.
 */
export type BillingPolicy = BillingConfig & { trialDays: number };

export const BillingPolicySchema = z.strictObject({
  trialDays: z.number().int().min(0).max(90),
  graceDays: z.number().int().min(0).max(60),
  trialExpiredCancelDays: z.number().int().min(1).max(365),
  suspendedCancelDays: z.number().int().min(1).max(365),
  captureGraceHours: z.number().int().min(0).max(168),
});

const KEY = "billing.policy";
const TTL_MS = 30_000;
let cached: { at: number; value: BillingPolicy } | null = null;

export function defaultBillingPolicy(env: Record<string, string | undefined> = process.env): BillingPolicy {
  const n = Number(env.BILLING_TRIAL_DAYS ?? 14);
  return { ...billingConfigFromEnv(env), trialDays: Number.isInteger(n) && n >= 0 && n <= 90 ? n : 14 };
}

type SettingsReader = { platformSetting: { findUnique: (args: { where: { key: string } }) => PromiseLike<{ value: unknown } | null> } };

/**
 * Pass `db` (the transaction client) when called inside a transaction, so the
 * read uses the transaction's connection instead of a second pool connection.
 */
export async function getBillingPolicy(now = Date.now(), db: SettingsReader = prisma): Promise<BillingPolicy> {
  if (cached && now - cached.at < TTL_MS) return cached.value;
  const base = defaultBillingPolicy();
  let value = base;
  try {
    const row = await db.platformSetting.findUnique({ where: { key: KEY } });
    const parsed = BillingPolicySchema.partial().safeParse(row?.value ?? {});
    if (parsed.success) value = { ...base, ...parsed.data };
  } catch {
    // Settings table unavailable (e.g. before migration): fall back to defaults.
  }
  cached = { at: now, value };
  return value;
}

export async function setBillingPolicy(input: Partial<BillingPolicy>, updatedById: string): Promise<{ before: BillingPolicy; after: BillingPolicy }> {
  const before = await getBillingPolicy(0);
  const after = BillingPolicySchema.parse({ ...before, ...input });
  await prisma.platformSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: after, updatedById }, update: { value: after, updatedById } });
  cached = null;
  return { before, after };
}

export function clearBillingPolicyCache() {
  cached = null;
}
