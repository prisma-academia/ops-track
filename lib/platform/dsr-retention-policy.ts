import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";

/**
 * Q4 (owner decision 2026-12-24, CON-012 / TEN-004): what we keep about a
 * person or a workspace once they are erased or deleted.
 *
 * Always kept: financial, ledger and audit rows (tax and legal reasons).
 * Personal fields (names, e-mails, phones) are blanked by a DSR erase
 * (lib/platform/dsr-erase.ts).
 *
 * The one switch: whether invoices kept after a workspace is deleted
 * (RetainedBillingInvoice) keep the buyer's name and TIN. Off by default:
 * "Deleted workspace" and no TIN. Turn it on only if counsel confirms the tax
 * rules require the buyer's identity on retained invoices. Platform context;
 * PlatformSetting key `privacy.retention`.
 */
export const RETENTION_POLICY_KEY = "privacy.retention";

export const RetentionPolicySchema = z.strictObject({
  keepBuyerIdentityOnRetainedInvoices: z.boolean(),
  /** Why (e.g. counsel's advice, reference). Required when switching on. */
  note: z.string().trim().max(500).optional(),
});
export type RetentionPolicy = z.infer<typeof RetentionPolicySchema> & { updatedAt: string | null; updatedById: string | null };

export const DEFAULT_RETENTION_POLICY: RetentionPolicy = { keepBuyerIdentityOnRetainedInvoices: false, updatedAt: null, updatedById: null };

/** Read fresh each time (only the console page and the daily deletion job ask). Unreadable means the safe default. */
export async function getRetentionPolicy(): Promise<RetentionPolicy> {
  try {
    const row = await prisma.platformSetting.findFirst({ where: { key: RETENTION_POLICY_KEY } });
    const parsed = RetentionPolicySchema.partial().safeParse(row?.value ?? {});
    if (!parsed.success || !row) return DEFAULT_RETENTION_POLICY;
    return { ...DEFAULT_RETENTION_POLICY, ...parsed.data, updatedAt: row.updatedAt.toISOString(), updatedById: row.updatedById };
  } catch {
    return DEFAULT_RETENTION_POLICY;
  }
}

export async function setRetentionPolicy(input: z.infer<typeof RetentionPolicySchema>, actorId: string) {
  if (input.keepBuyerIdentityOnRetainedInvoices && (input.note?.length ?? 0) < 10) {
    throw new DomainError(400, "validation_error", "Say why the tax rules need the buyer's name and TIN kept (for example counsel's advice and its date).");
  }
  const before = await getRetentionPolicy();
  const value = { keepBuyerIdentityOnRetainedInvoices: input.keepBuyerIdentityOnRetainedInvoices, ...(input.note ? { note: input.note } : {}) };
  await prisma.platformSetting.upsert({
    where: { key: RETENTION_POLICY_KEY },
    create: { key: RETENTION_POLICY_KEY, value, updatedById: actorId },
    update: { value, updatedById: actorId },
  });
  return { before, after: await getRetentionPolicy() };
}
