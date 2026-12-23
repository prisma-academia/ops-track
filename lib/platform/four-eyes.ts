import type { PlatformApproval, Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hasPermission, PERMISSIONS, type PermissionKey, type PlatformActor } from "@/lib/auth/permissions";
import { applyTenantTransitionTx } from "@/lib/tenant/lifecycle";
import { enqueueBillingNotice } from "@/lib/billing/comms";
import { adjustCredit } from "@/lib/billing/console";
import { grantCouponTx } from "@/lib/billing/coupons";
import { voidInvoice } from "@/lib/billing/console-invoices";
import { formatNaira } from "@/lib/billing/money";
import { assignStaffRole, platformActorFromDb, type AssignableStaffRole } from "@/lib/auth/staff-role-assign";
import { ASSIGNABLE_STAFF_ROLES, STAFF_ROLE_INFO, type StaffRole } from "@/lib/auth/staff-roles";

/**
 * CON-003: four-eyes approval for destructive console actions (todov1/22 §2.1).
 * One staff member asks (reason required), a different one approves, and the
 * action runs in the same transaction as the approval, so an approval never
 * records "executed" for a change that didn't happen. If the action is no
 * longer allowed (the workspace moved on), approving fails and the request
 * stays open for the requester to withdraw.
 *
 * Kinds are registered below; refunds and plan price changes can join later
 * with their own executor. CON-001: staff role changes (`staff.set_role`).
 */
export const APPROVAL_TTL_HOURS = 72;

type Tx = Omit<typeof prisma, "$connect" | "$disconnect" | "$on" | "$transaction" | "$extends">;
type Executor = (tx: Tx, approval: PlatformApproval, approverId: string, now: Date) => Promise<unknown>;

export const APPROVAL_KINDS = {
  "tenant.schedule_deletion": {
    label: "Schedule workspace deletion",
    permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key,
    execute: (async (tx, a, approverId, now) => {
      const row = await applyTenantTransitionTx(tx, {
        tenantId: a.targetId,
        action: "schedule_deletion",
        reason: `${a.reason} (approved by a second staff member)`,
        actorId: approverId,
        now,
      });
      // CON-003: tell the owners, with the date (T-7 and T-1 warnings follow from the daily job).
      if (row.deletionDueAt) await enqueueBillingNotice(tx, a.targetId, "deletion_scheduled", { date: row.deletionDueAt }, `deletion_scheduled:${a.targetId}:${now.toISOString()}`);
      return row;
    }) as Executor,
  },
  // CON-001 / todov1/22 §2.1: a staff role change needs a second approver. It runs as the
  // approver, so they need the same rights the change needs (an owner for owner changes).
  "staff.set_role": {
    label: "Change a staff member's console role",
    permission: PERMISSIONS.PLATFORM_USERS_WRITE.key,
    execute: (async (tx, a, approverId) => {
      const role = (a.payload as { role?: string } | null)?.role;
      if (!role || !(ASSIGNABLE_STAFF_ROLES as readonly string[]).includes(role)) throw new DomainError(409, "approval_closed", "This request no longer names a valid role.");
      const approver = await platformActorFromDb(approverId, tx);
      return assignStaffRole(approver, a.targetId, role as AssignableStaffRole, tx);
    }) as Executor,
  },
  // CON-004: credit adjustments of ₦100,000 or more (either way) and strong coupons
  // (lib/billing/four-eyes-rules.ts). The entry is recorded as made by the requester.
  "billing.credit_adjust": {
    label: "Adjust workspace credit",
    permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key,
    execute: (async (tx, a) => {
      const p = (a.payload as { amountKobo?: string; note?: string } | null) ?? {};
      if (!a.tenantId || !p.amountKobo || !/^-?\d{1,13}$/.test(p.amountKobo)) throw new DomainError(409, "approval_closed", "This request no longer names a valid amount.");
      return adjustCredit(a.tenantId, BigInt(p.amountKobo), `${p.note ?? a.reason} (approved by a second staff member)`, a.requestedById, tx);
    }) as Executor,
  },
  "billing.coupon_grant": {
    label: "Apply a coupon to a workspace",
    permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key,
    execute: (async (tx, a, _approverId, now) => {
      const code = (a.payload as { code?: string } | null)?.code;
      if (!a.tenantId || !code) throw new DomainError(409, "approval_closed", "This request no longer names a coupon.");
      // The executor runs inside decideApproval's transaction; the types differ only in how they are derived.
      return grantCouponTx(tx as unknown as Parameters<typeof grantCouponTx>[0], a.tenantId, code, a.requestedById, now);
    }) as Executor,
  },
  // CON-004: voiding an invoice of ₦100,000 or more (lib/billing/four-eyes-rules.ts).
  "billing.invoice_void": {
    label: "Void a large invoice",
    permission: PERMISSIONS.PLATFORM_BILLING_WRITE.key,
    execute: (async (tx, a, approverId, now) => {
      const reason = (a.payload as { reason?: string } | null)?.reason ?? a.reason;
      return voidInvoice(a.targetId, `${reason} (approved by a second staff member)`, approverId, now, tx);
    }) as Executor,
  },
} satisfies Record<string, { label: string; permission: PermissionKey; execute: Executor }>;

export type ApprovalKind = keyof typeof APPROVAL_KINDS;
export type ApprovalDecision = "approve" | "reject" | "cancel";

export function isApprovalKind(kind: string): kind is ApprovalKind {
  return Object.prototype.hasOwnProperty.call(APPROVAL_KINDS, kind);
}

export function approvalLabel(kind: string): string {
  return isApprovalKind(kind) ? APPROVAL_KINDS[kind].label : kind;
}

/** Pure: who may take a decision on a request. Returns an error to throw, or null. */
export function decisionError(
  approval: Pick<PlatformApproval, "kind" | "status" | "requestedById" | "expiresAt"> & { targetType?: string; targetId?: string },
  decision: ApprovalDecision,
  actor: PlatformActor,
  now: Date,
): DomainError | null {
  if (approval.status !== "PENDING") return new DomainError(409, "approval_closed", "This request has already been decided.");
  if (approval.expiresAt.getTime() <= now.getTime()) return new DomainError(409, "approval_expired", "This request has expired. Ask again if it's still needed.");
  if (decision === "cancel") {
    if (approval.requestedById !== actor.userId && !actor.isSuperAdmin) {
      return new DomainError(403, "forbidden", "Only the person who asked, or an owner, can withdraw this request.");
    }
    return null;
  }
  if (approval.requestedById === actor.userId) {
    return new DomainError(403, "four_eyes_same_actor", decision === "approve" ? "A different staff member has to approve your own request." : "Withdraw your own request instead of rejecting it.");
  }
  // A staff member can't approve a change to their own account.
  if (approval.targetType === "PlatformUser" && approval.targetId === actor.userId) {
    return new DomainError(403, "four_eyes_same_actor", "Someone else has to decide a change to your own account.");
  }
  const kind = isApprovalKind(approval.kind) ? APPROVAL_KINDS[approval.kind] : null;
  if (!kind) return new DomainError(409, "approval_closed", "This kind of request can no longer be decided.");
  if (!hasPermission(actor, kind.permission)) return new DomainError(403, "forbidden", "You don't have permission to decide this request.");
  return null;
}

/** Mark open requests past their time as EXPIRED (lazy; nothing schedules it). */
export async function expireStaleApprovals(now = new Date(), where: Prisma.PlatformApprovalWhereInput = {}) {
  const r = await prisma.platformApproval.updateMany({ where: { ...where, status: "PENDING", expiresAt: { lte: now } }, data: { status: "EXPIRED", decidedAt: now } });
  return r.count;
}

export async function requestApproval(input: {
  kind: ApprovalKind;
  tenantId: string | null;
  targetType: string;
  targetId: string;
  payload?: Prisma.InputJsonValue;
  reason: string;
  requestedById: string;
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (!reason) throw new DomainError(400, "validation_error", "Give a reason for this request.");
  await expireStaleApprovals(now, { kind: input.kind, targetId: input.targetId });
  return prisma.$transaction(async (tx) => {
    const open = await tx.platformApproval.findFirst({ where: { kind: input.kind, targetId: input.targetId, status: "PENDING" }, select: { id: true } });
    if (open) throw new DomainError(409, "approval_pending", "This is already waiting for a second approver.");
    return tx.platformApproval.create({
      data: {
        kind: input.kind,
        tenantId: input.tenantId,
        targetType: input.targetType,
        targetId: input.targetId,
        payload: input.payload ?? {},
        reason,
        requestedById: input.requestedById,
        requestedAt: now,
        expiresAt: new Date(now.getTime() + APPROVAL_TTL_HOURS * 3_600_000),
      },
    });
  });
}

/**
 * Approve (runs the action), reject (note required) or withdraw a request.
 * The PENDING → decided step is a guarded update, so two approvers clicking at
 * once can't both run the action.
 */
export async function decideApproval(input: { id: string; decision: ApprovalDecision; actor: PlatformActor; note?: string | null; now?: Date }) {
  const now = input.now ?? new Date();
  const note = input.note?.trim() || null;
  if (input.decision === "reject" && !note) throw new DomainError(400, "validation_error", "Say why you are rejecting this request.");
  const existing = await prisma.platformApproval.findUnique({ where: { id: input.id } });
  if (!existing) throw new DomainError(404, "not_found", "Request not found.");
  const err = decisionError(existing, input.decision, input.actor, now);
  if (err) {
    if (err.code === "approval_expired") await expireStaleApprovals(now, { id: existing.id });
    throw err;
  }
  const status = input.decision === "approve" ? "EXECUTED" : input.decision === "reject" ? "REJECTED" : "CANCELLED";
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.platformApproval.updateMany({
      where: { id: existing.id, status: "PENDING", expiresAt: { gt: now } },
      data: { status, decidedById: input.actor.userId, decidedAt: now, decisionNote: note, executedAt: input.decision === "approve" ? now : null },
    });
    if (claimed.count === 0) throw new DomainError(409, "approval_closed", "This request has already been decided.");
    let result: unknown = null;
    if (input.decision === "approve") {
      result = await APPROVAL_KINDS[existing.kind as ApprovalKind].execute(tx, existing, input.actor.userId, now);
    }
    const approval = await tx.platformApproval.findUniqueOrThrow({ where: { id: existing.id } });
    return { approval, result, before: existing };
  });
}

export type ApprovalRow = Awaited<ReturnType<typeof listApprovals>>[number];

/** Requests for the console, newest first, with the staff names resolved. */
export async function listApprovals(filter: { status?: PlatformApproval["status"]; tenantId?: string; take?: number } = {}, now = new Date()) {
  await expireStaleApprovals(now, filter.tenantId ? { tenantId: filter.tenantId } : {});
  const rows = await prisma.platformApproval.findMany({
    where: { ...(filter.status ? { status: filter.status } : {}), ...(filter.tenantId ? { tenantId: filter.tenantId } : {}) },
    orderBy: { requestedAt: "desc" },
    take: Math.min(filter.take ?? 50, 200),
  });
  const staffIds = [...new Set(rows.flatMap((r) => [r.requestedById, r.decidedById, r.targetType === "PlatformUser" ? r.targetId : null]).filter((v): v is string => !!v))];
  const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((v): v is string => !!v))];
  const [staff, tenants] = await Promise.all([
    staffIds.length ? prisma.platformUser.findMany({ where: { id: { in: staffIds } }, select: { id: true, email: true, firstName: true, lastName: true } }) : [],
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true } }) : [],
  ]);
  const who = new Map(staff.map((s) => [s.id, `${s.firstName ?? ""} ${s.lastName ?? ""}`.trim() || s.email]));
  const ws = new Map(tenants.map((t) => [t.id, t]));
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    label: approvalLabel(r.kind),
    tenantId: r.tenantId,
    tenantName: r.tenantId ? (ws.get(r.tenantId)?.name ?? null) : null,
    targetType: r.targetType,
    targetId: r.targetId,
    /** CON-001: the staff member a role change is for, and the role asked for. */
    targetName: r.targetType === "PlatformUser" ? (who.get(r.targetId) ?? r.targetId) : null,
    detail: detailOf(r),
    reason: r.reason,
    status: r.status,
    requestedById: r.requestedById,
    requestedBy: who.get(r.requestedById) ?? r.requestedById,
    requestedAt: r.requestedAt.toISOString(),
    expiresAt: r.expiresAt.toISOString(),
    decidedBy: r.decidedById ? (who.get(r.decidedById) ?? r.decidedById) : null,
    decidedAt: r.decidedAt?.toISOString() ?? null,
    decisionNote: r.decisionNote,
  }));
}

function detailOf(r: PlatformApproval): string | null {
  if (r.kind === "billing.credit_adjust") {
    const amount = (r.payload as { amountKobo?: string } | null)?.amountKobo;
    if (amount && /^-?\d+$/.test(amount)) return `${amount.startsWith("-") ? "Remove" : "Add"} ${formatNaira(BigInt(amount.replace("-", "")))} credit`;
    return null;
  }
  if (r.kind === "billing.coupon_grant") {
    const p = (r.payload as { code?: string; describe?: string } | null) ?? {};
    return p.describe ?? (p.code ? `Coupon ${p.code}` : null);
  }
  if (r.kind === "billing.invoice_void") {
    const p = (r.payload as { number?: string | null; totalKobo?: string } | null) ?? {};
    const total = p.totalKobo && /^\d+$/.test(p.totalKobo) ? ` (${formatNaira(BigInt(p.totalKobo))})` : "";
    return `Void invoice ${p.number ?? "draft"}${total}`;
  }
  if (r.kind === "staff.set_role") {
    const role = (r.payload as { role?: string; fromRole?: string } | null) ?? {};
    const label = (k?: string) => (k && k in STAFF_ROLE_INFO ? STAFF_ROLE_INFO[k as StaffRole].label : null);
    const to = label(role.role);
    const from = label(role.fromRole);
    return to ? (from ? `${from} → ${to}` : `New role: ${to}`) : null;
  }
  return null;
}
