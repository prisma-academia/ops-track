import { DomainError } from "@/lib/api/domain-error";
import type { ErrorCode } from "@/lib/api/error-catalogue";
import { prisma } from "@/lib/db/client";
import type { PermissionKey } from "@/lib/auth/permissions";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { effectiveLimit, scopedLimitsFor, type ApprovalScope } from "@/lib/auth/approval-limits";

/**
 * ID-002: approval rules in one place. Each rule says what is being approved,
 * whether maker ≠ checker applies, and whether amounts are limited. Limits:
 *
 *  1. the approver holds the (web) permission; owners always do,
 *  2. maker ≠ checker; the owner is exempt unless the tenant policy says otherwise,
 *  3. amounts at or above the policy's owner threshold need the owner,
 *  4. below that, a user with an approval limit can approve up to it; limits
 *     for the item's expense category or station (ID-002 follow-up,
 *     lib/auth/approval-limits.ts) also apply, and the lowest wins.
 */
export type ApprovalRuleKey = "expense.approve" | "expense.reject" | "expense.void" | "payment.review" | "settlement.approve" | "price.approve" | "cash.confirm" | "trip_cash.approve";

type Rule = { what: string; sod: boolean; amountLimited: boolean; ownerThreshold?: (p: Awaited<ReturnType<typeof getTenantPolicy>>) => number };

export const APPROVAL_RULES: Record<ApprovalRuleKey, Rule> = {
  "expense.approve": { what: "an expense", sod: true, amountLimited: true, ownerThreshold: (p) => p.approvals.expenseAmount },
  "expense.reject": { what: "an expense", sod: true, amountLimited: false },
  // FIN-004: voiding a paid expense undoes a payment, so it follows the same limits as approving it.
  "expense.void": { what: "an expense", sod: true, amountLimited: true, ownerThreshold: (p) => p.approvals.expenseAmount },
  "payment.review": { what: "a payment", sod: true, amountLimited: true },
  // FLT-005: the preparer of a trip settlement can't approve it; amounts follow approval limits.
  "settlement.approve": { what: "a settlement", sod: true, amountLimited: true },
  // ID-002 follow-up: price changes (PRC) and lodgement confirmations (STN-004) on the same table.
  "price.approve": { what: "a price change", sod: true, amountLimited: false },
  "cash.confirm": { what: "a lodgement", sod: true, amountLimited: false },
  // Q12 (FLT-010): a driver cash settlement or write-off above policy.approvals.driverCashAmount; the settler can't approve it.
  "trip_cash.approve": { what: "a driver cash settlement", sod: true, amountLimited: true },
};

export type ApprovalActor = { userId: string; isOwner: boolean; permissions: ReadonlySet<string> };
export type ApprovalFacts = {
  permission: PermissionKey;
  recordedById?: string | null;
  amount?: number | null;
  ownerMaySelfApprove: boolean;
  ownerThreshold: number;
  userLimit: number | null;
  /** ID-002 follow-up: set when the limit that applies is a category or station limit (for the message). */
  userLimitLabel?: string | null;
};
export type ApprovalDecision = { ok: true } | { ok: false; status: number; code: ErrorCode; message: string };

const naira = (n: number) => `₦${n.toLocaleString("en-NG")}`;

/** Pure: apply a rule to the facts. */
export function decideApproval(rule: Rule, actor: ApprovalActor, f: ApprovalFacts): ApprovalDecision {
  if (!actor.isOwner && !actor.permissions.has(f.permission)) {
    return { ok: false, status: 403, code: "approval_forbidden", message: `You do not have permission to review ${rule.what}.` };
  }
  const own = !!f.recordedById && f.recordedById === actor.userId;
  if (rule.sod && own && (!actor.isOwner || !f.ownerMaySelfApprove)) {
    return { ok: false, status: 403, code: "sod_self_review", message: `You cannot review ${rule.what} that you recorded yourself.` };
  }
  if (rule.amountLimited && !actor.isOwner && f.amount != null) {
    if (f.ownerThreshold > 0 && f.amount >= f.ownerThreshold) {
      return { ok: false, status: 403, code: "owner_approval_required", message: `Amounts of ${naira(f.ownerThreshold)} or more need the owner's approval.` };
    }
    if (f.userLimit != null && f.amount > f.userLimit) {
      return { ok: false, status: 403, code: "approval_limit_exceeded", message: `This is above your approval limit of ${naira(f.userLimit)}${f.userLimitLabel ? ` for ${f.userLimitLabel}` : ""}. Ask someone with a higher limit, or the owner.` };
    }
  }
  return { ok: true };
}

/** Load the facts for a tenant actor and enforce the rule (throws DomainError). */
export async function assertApproval(
  actor: ApprovalActor & { tenantId: string },
  ruleKey: ApprovalRuleKey,
  input: { permission: PermissionKey; recordedById?: string | null; amount?: number | null; /** ID-002 follow-up: the item's expense category and station, for scoped limits. */ scope?: ApprovalScope },
) {
  const rule = APPROVAL_RULES[ruleKey];
  const policy = await getTenantPolicy(actor.tenantId);
  const needsLimit = rule.amountLimited && !actor.isOwner && input.amount != null;
  const user = needsLimit ? await prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { approvalLimit: true } }) : null;
  const scoped = needsLimit ? ((await scopedLimitsFor(actor.tenantId, [actor.userId], input.scope)).get(actor.userId) ?? []) : [];
  const limit = effectiveLimit(user?.approvalLimit != null ? Number(user.approvalLimit) : null, scoped, input.scope);
  const decision = decideApproval(rule, actor, {
    permission: input.permission,
    recordedById: input.recordedById,
    amount: input.amount,
    ownerMaySelfApprove: policy.approvals.ownerMaySelfApprove,
    ownerThreshold: rule.ownerThreshold?.(policy) ?? 0,
    userLimit: limit?.limit ?? null,
    userLimitLabel: limit?.label ?? null,
  });
  if (!decision.ok) throw new DomainError(decision.status, decision.code, decision.message);
}

/**
 * ID-002: maker ≠ checker for flows whose permission check is their own (price
 * rights, bank rights): refuses reviewing your own record, the owner included
 * when the tenant policy turns owner self-approval off. Throws DomainError.
 */
export async function assertNotOwnRecord(actor: { tenantId: string; userId: string; isOwner: boolean }, ruleKey: ApprovalRuleKey, recordedById: string | null | undefined) {
  const rule = APPROVAL_RULES[ruleKey];
  if (!rule.sod || !recordedById || recordedById !== actor.userId) return;
  if (actor.isOwner && (await getTenantPolicy(actor.tenantId)).approvals.ownerMaySelfApprove) return;
  throw new DomainError(403, "sod_self_review", `Someone else must review ${rule.what} you recorded.`);
}
