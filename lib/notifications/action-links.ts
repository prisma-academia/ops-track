import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { enqueue } from "@/lib/outbox";
import { drainSoon } from "@/lib/outbox/run";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/auth/tokens";
import { verifyPassword } from "@/lib/auth/password";
import { APPROVAL_RULES, decideApproval } from "@/lib/auth/approvals";
import { effectiveLimit, scopedLimitsFor } from "@/lib/auth/approval-limits";
import { canonicalPermissions } from "@/lib/auth/permission-merge";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { applyExpenseStatus, assertExpenseDecision } from "@/lib/finance/expense-approval";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { formatMoney } from "@/lib/format";
import { urls } from "@/lib/hosts";
import { notifyInApp } from "./in-app";

/**
 * NOT-005 (US-15.3): approve from the notification. When a station expense
 * is recorded, each person who could approve it (permission, maker ≠ checker,
 * owner threshold and approval limit, ID-002) gets an e-mail with a link of
 * their own, plus an inbox note. The link:
 *
 *  - is an unguessable token; only its SHA-256 is stored (ActionLink),
 *  - works once, for that person only (they must be signed in as themselves),
 *    and stops working after `ACTION_LINK_TTL_HOURS`,
 *  - re-checks every approval rule when used, so a link never grants more
 *    than the Expenses page would,
 *  - needs the person's password again for amounts at or above the
 *    workspace's owner-approval threshold (step-up: tenant users have no
 *    authenticator app yet),
 *  - is dead once the expense was decided another way.
 */

export const EXPENSE_SUBMITTED_EVENT = "ExpenseSubmitted";
export const ACTION_LINK_TTL_HOURS = 48;
const KIND = "expense.review";
const STATION_PERMISSION = PERMISSIONS.TENANT_EXPENSES_WRITE.key;

/** Queue the approval links for a new station expense. Best effort: a failure never blocks recording it. */
export async function announceExpenseSubmitted(expense: { id: string; tenantId: string; context: string }) {
  if (expense.context !== "STATION") return;
  try {
    await enqueue(prisma, {
      type: EXPENSE_SUBMITTED_EVENT,
      tenantId: expense.tenantId,
      aggregateType: "Expense",
      aggregateId: expense.id,
      payload: { expenseId: expense.id },
      dedupeKey: `expense-submitted:${expense.id}`,
    });
    drainSoon();
  } catch (err) {
    logger.warn({ err, expenseId: expense.id }, "expense_submitted_enqueue_failed");
  }
}

const personName = (u: { firstName: string | null; lastName: string | null; email?: string | null } | null | undefined) =>
  (u ? `${u.firstName ?? ""} ${u.lastName ?? ""}`.trim() || u.email || "A colleague" : "A colleague");

/** Outbox subscriber: one link per eligible approver (once each, so a retry never mails twice). Platform context. */
export async function sendExpenseApprovalLinks(event: { tenantId: string | null; payload: unknown }) {
  const { expenseId } = event.payload as { expenseId: string };
  const expense = await prisma.expense.findUnique({
    where: { id: expenseId },
    include: { station: { select: { name: true } }, recordedBy: { select: { firstName: true, lastName: true, email: true } } },
  });
  if (!expense || expense.status !== "PENDING" || expense.context !== "STATION") return;
  const tenantId = expense.tenantId;
  const [tenant, policy, candidates, already] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true, name: true, settingsJson: true } }),
    getTenantPolicy(tenantId),
    prisma.tenantUser.findMany({
      where: {
        tenantId,
        status: "ACTIVE",
        id: { not: expense.recordedById },
        activeModules: { has: "STATION" },
        OR: [{ isOwner: true }, { stationPermissions: { has: STATION_PERMISSION } }],
      },
      select: { id: true, email: true, firstName: true, lastName: true, isOwner: true, stationPermissions: true, approvalLimit: true },
    }),
    prisma.actionLink.findMany({ where: { tenantId, kind: KIND, targetId: expense.id }, select: { userId: true } }),
  ]);
  if (!tenant) return;
  const amount = Number(expense.amount);
  const rule = APPROVAL_RULES["expense.approve"];
  const sentTo = new Set(already.map((a) => a.userId));
  // ID-002 follow-up: category and station limits narrow who gets a link.
  const scope = { category: expense.category, stationId: expense.stationId };
  const scoped = await scopedLimitsFor(tenantId, candidates.filter((u) => !u.isOwner).map((u) => u.id), scope);
  const approvers = candidates.filter((u) => {
    if (sentTo.has(u.id)) return false;
    const limit = effectiveLimit(u.approvalLimit != null ? Number(u.approvalLimit) : null, scoped.get(u.id) ?? [], scope);
    const decision = decideApproval(
      rule,
      { userId: u.id, isOwner: u.isOwner, permissions: new Set(canonicalPermissions(u.stationPermissions)) },
      {
        permission: STATION_PERMISSION,
        recordedById: expense.recordedById,
        amount,
        ownerMaySelfApprove: policy.approvals.ownerMaySelfApprove,
        ownerThreshold: policy.approvals.expenseAmount,
        userLimit: limit?.limit ?? null,
      },
    );
    return decision.ok;
  });
  if (!approvers.length) return;

  const money = formatMoney(expense.amount.toString());
  const where = expense.station?.name ?? "a station";
  const title = `Expense to approve: ${money} at ${where}`;
  const body = `${personName(expense.recordedBy)} recorded ${money} (${expense.category.toLowerCase().replace(/_/g, " ")}) at ${where}: "${expense.description}". Approve or reject it from the link, or from the Expenses page.`;
  const brand = emailBrandFromTenant(tenant);
  const expiresAt = new Date(Date.now() + ACTION_LINK_TTL_HOURS * 3_600_000);

  for (const u of approvers) {
    const raw = newOpaqueToken();
    const link = await prisma.actionLink.create({
      data: { tenantId, userId: u.id, kind: KIND, targetId: expense.id, tokenHash: hashOpaqueToken(raw), expiresAt },
    });
    try {
      await sendEmail({
        to: u.email,
        subject: title,
        html: notificationEmail({
          name: personName(u),
          title,
          body: `${body}\n\nThe link works once, only for you, for ${ACTION_LINK_TTL_HOURS} hours.`,
          moduleLabel: "Station",
          brand,
          action: { label: "Review the expense", url: actionLinkUrl(tenant.slug, raw) },
        }),
        text: `${body}\n\n${actionLinkUrl(tenant.slug, raw)}`,
      });
    } catch (err) {
      // Not sent: remove the link so the retry issues (and mails) a fresh one.
      await prisma.actionLink.deleteMany({ where: { id: link.id } });
      throw err;
    }
  }
  await notifyInApp({ tenantId, module: "STATION", title, body, userIds: approvers.map((u) => u.id) });
}

export function actionLinkUrl(tenantSlug: string, rawToken: string) {
  return urls.tenant(tenantSlug, `/admin/workspace/approve/${encodeURIComponent(rawToken)}`);
}

export type ExpenseLinkView = {
  kind: "expense";
  expense: {
    id: string;
    amount: string;
    category: string;
    description: string;
    paymentMethod: string;
    status: string;
    stationName: string | null;
    recordedBy: string;
    createdAt: string;
  };
  expiresAt: string;
  /** The amount is at or above the owner threshold: the password is asked again. */
  needsPassword: boolean;
  /** Set when the expense was already approved, rejected or voided. */
  decided: boolean;
};

/** The link for the signed-in user (tenant context bound). Throws action_link_* when it can't be used. */
async function loadLink(actor: TenantActor, rawToken: string, now = new Date()) {
  const link = await prisma.actionLink.findUnique({ where: { tokenHash: hashOpaqueToken(rawToken) } });
  // Someone else's link reads as unknown: it says nothing about the record.
  if (!link || link.tenantId !== actor.tenantId || link.userId !== actor.userId || link.kind !== KIND) {
    throw new DomainError(404, "action_link_invalid", "This link isn't valid for your account. Open the record from the app instead.");
  }
  if (link.usedAt) throw new DomainError(409, "action_link_used", "This link has already been used.");
  if (link.expiresAt <= now) throw new DomainError(410, "action_link_expired", "This link has expired. Open the expense from the Expenses page.");
  return link;
}

export async function viewActionLink(actor: TenantActor, rawToken: string): Promise<ExpenseLinkView> {
  const link = await loadLink(actor, rawToken);
  const expense = await prisma.expense.findUnique({
    where: { id: link.targetId },
    include: { station: { select: { name: true } }, recordedBy: { select: { firstName: true, lastName: true, email: true } } },
  });
  if (!expense || expense.tenantId !== actor.tenantId) throw new DomainError(404, "action_link_invalid", "The expense behind this link no longer exists.");
  const policy = await getTenantPolicy(actor.tenantId);
  return {
    kind: "expense",
    expense: {
      id: expense.id,
      amount: expense.amount.toString(),
      category: expense.category,
      description: expense.description,
      paymentMethod: expense.paymentMethod,
      status: expense.status,
      stationName: expense.station?.name ?? null,
      recordedBy: personName(expense.recordedBy),
      createdAt: expense.createdAt.toISOString(),
    },
    expiresAt: link.expiresAt.toISOString(),
    needsPassword: needsPasswordFor(Number(expense.amount), policy.approvals.expenseAmount),
    decided: expense.status !== "PENDING",
  };
}

/** Pure: step-up applies at or above the owner threshold (0 = off). */
export function needsPasswordFor(amount: number, ownerThreshold: number) {
  return ownerThreshold > 0 && amount >= ownerThreshold;
}

/** Approve or reject through the link. Every approval rule is applied again. */
export async function redeemActionLink(
  actor: TenantActor,
  input: { token: string; decision: "approve" | "reject"; password?: string | null },
  meta: { ip: string | null; userAgent: string | null },
) {
  const link = await loadLink(actor, input.token);
  const expense = await prisma.expense.findUnique({ where: { id: link.targetId } });
  if (!expense || expense.tenantId !== actor.tenantId) throw new DomainError(404, "action_link_invalid", "The expense behind this link no longer exists.");
  if (expense.status !== "PENDING") throw new DomainError(409, "action_link_decided", "This expense has already been decided.");

  const policy = await getTenantPolicy(actor.tenantId);
  if (input.decision === "approve" && needsPasswordFor(Number(expense.amount), policy.approvals.expenseAmount)) {
    if (!input.password) throw new DomainError(403, "reauth_required", "Enter your password to approve an amount this large.");
    const user = await prisma.tenantUser.findUnique({ where: { id: actor.userId }, select: { passwordHash: true } });
    if (!user || !(await verifyPassword(user.passwordHash, input.password))) throw new DomainError(401, "reauth_failed", "That password is not right.");
  }
  const target = input.decision === "approve" ? "APPROVED" : "REJECTED";
  await assertExpenseDecision(actor, expense, target, STATION_PERMISSION);

  // Claim the link first: two taps (or two devices) act once.
  const now = new Date();
  const claimed = await prisma.actionLink.updateMany({ where: { id: link.id, usedAt: null }, data: { usedAt: now, outcome: target } });
  if (!claimed.count) throw new DomainError(409, "action_link_used", "This link has already been used.");
  try {
    await applyExpenseStatus(prisma, { expenseId: expense.id, tenantId: actor.tenantId, actorUserId: actor.userId, status: target });
  } catch (err) {
    await prisma.actionLink.updateMany({ where: { id: link.id, usedAt: now }, data: { usedAt: null, outcome: null } });
    throw err;
  }
  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: `expense.${target.toLowerCase()}`,
    tenantId: actor.tenantId,
    targetType: "Expense",
    targetId: expense.id,
    after: { status: target, approverId: actor.userId, via: "action_link", linkId: link.id, steppedUp: !!input.password } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return { expenseId: expense.id, status: target };
}
