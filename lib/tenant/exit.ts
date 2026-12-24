import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { verifyPassword } from "@/lib/auth/password";
import { invalidateTenantAccess } from "@/lib/billing/access";
import { enqueueBillingNotice } from "@/lib/billing/comms";
import { voidOpenUnpaidInvoices } from "@/lib/billing/invoices";
import { applyTenantTransitionTx, deletionCoolingOffDays } from "./lifecycle";
import { invalidateTenant } from "./gate-cache";

/**
 * BIL-011: "Delete my workspace" (todov1/23 §3.4). The owner confirms with
 * their password (step-up) and by typing the workspace address. Then, in one
 * transaction:
 *   - a live subscription ends now (open unpaid invoices are voided; nothing
 *     is refunded automatically),
 *   - the workspace moves to PENDING_DELETION with the 30-day cooling-off
 *     (`deletionDueAt`), which closes it at the gate for everyone,
 *   - the "deletion scheduled" notice is queued (T-7 and T-1 warnings follow).
 * The caller ends every session afterwards. Exports already made stay
 * downloadable through their signed link; support can cancel the deletion
 * from the console (cancel_deletion) until it is carried out (TEN-004).
 */
export const DELETION_REASONS = ["closing_business", "switching", "too_expensive", "missing_features", "duplicate_workspace", "other"] as const;
export type DeletionReason = (typeof DELETION_REASONS)[number];

export async function requestWorkspaceDeletion(input: {
  tenantId: string;
  userId: string;
  password: string;
  confirm: string;
  reason: DeletionReason;
  comment?: string | null;
  now?: Date;
}): Promise<{ status: "PENDING_DELETION"; deletionDueAt: string; subscriptionEnded: boolean }> {
  const now = input.now ?? new Date();
  const [user, tenant] = await Promise.all([
    prisma.tenantUser.findUnique({ where: { id: input.userId }, select: { tenantId: true, isOwner: true, status: true, passwordHash: true } }),
    prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { slug: true, status: true } }),
  ]);
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  if (!user || user.tenantId !== input.tenantId || !user.isOwner || user.status !== "ACTIVE") {
    throw new DomainError(403, "forbidden", "Only the workspace owner can delete the workspace.");
  }
  if (!(await verifyPassword(user.passwordHash, input.password))) {
    throw new DomainError(401, "invalid_credentials", "That password isn't right.");
  }
  if (input.confirm.trim().toLowerCase() !== tenant.slug.toLowerCase()) {
    throw new DomainError(400, "confirmation_mismatch", `Type the workspace address "${tenant.slug}" to confirm.`);
  }
  const reason = `Owner requested deletion (${input.reason})${input.comment?.trim() ? `: ${input.comment.trim().slice(0, 500)}` : ""}`;

  // Leaving must work in every billing state, so the read-only write policy the
  // guard may have bound does not apply here (same tenant, no policy).
  const out = await runWithContext({ mode: "tenant-admin", tenantId: input.tenantId }, () => prisma.$transaction(async (tx) => {
    let subscriptionEnded = false;
    const sub = await tx.billingSubscription.findUnique({ where: { tenantId: input.tenantId }, select: { id: true, status: true } });
    if (sub && sub.status !== "CANCELLED") {
      await tx.billingSubscription.update({ where: { id: sub.id }, data: { status: "CANCELLED", cancelledAt: now, cancelAtPeriodEnd: false } });
      await voidOpenUnpaidInvoices(tx, sub.id, ["SUBSCRIPTION", "RENEWAL", "PRORATION"]);
      subscriptionEnded = true;
    }
    const row = await applyTenantTransitionTx(tx, { tenantId: input.tenantId, action: "request_deletion", reason, actorId: input.userId, now });
    const due = row.deletionDueAt ?? new Date(now.getTime() + deletionCoolingOffDays() * 86_400_000);
    await enqueueBillingNotice(tx, input.tenantId, "deletion_scheduled", { date: due }, `deletion_scheduled:${input.tenantId}:${now.toISOString()}`);
    return { status: "PENDING_DELETION" as const, deletionDueAt: due.toISOString(), subscriptionEnded };
  }));
  invalidateTenant(input.tenantId);
  invalidateTenantAccess(input.tenantId);
  return out;
}
