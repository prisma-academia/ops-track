import type { TenantStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { invalidateTenant } from "./gate-cache";
import { assertDeletionNotRunning } from "./deletion";

/**
 * TEN-002 (L1): the workspace's own status, set by the platform or by the
 * system. (Subscription states live in lib/billing/lifecycle.ts.) Every change
 * names a reason, stamps the tenant and is written to the transition log.
 * Worker-safe: no next/* imports; callers revoke sessions where needed.
 *
 * CON-003 adds scheduled deletion: SUSPENDED/ARCHIVED → PENDING_DELETION
 * (four-eyes in the console, lib/platform/four-eyes.ts) with a cooling-off
 * window, and cancel_deletion back to ARCHIVED while the workspace still exists.
 * BIL-011 adds request_deletion: the owner closes their own workspace.
 */
export type TenantAction = "suspend" | "archive" | "restore" | "schedule_deletion" | "cancel_deletion" | "request_deletion";

export const tenantMachine = defineMachine<TenantStatus, TenantAction>("tenant", {
  suspend: { from: ["ACTIVE"], to: "SUSPENDED", label: "Suspend the workspace" },
  archive: { from: ["ACTIVE", "SUSPENDED"], to: "ARCHIVED", label: "Archive the workspace" },
  restore: { from: ["SUSPENDED", "ARCHIVED"], to: "ACTIVE", label: "Restore the workspace" },
  schedule_deletion: { from: ["SUSPENDED", "ARCHIVED"], to: "PENDING_DELETION", label: "Schedule deletion of the workspace" },
  cancel_deletion: { from: ["PENDING_DELETION"], to: "ARCHIVED", label: "Cancel the scheduled deletion" },
  // BIL-011: the owner asks for deletion themselves (password + typed address; lib/tenant/exit.ts).
  request_deletion: { from: ["ACTIVE", "SUSPENDED", "ARCHIVED"], to: "PENDING_DELETION", label: "Delete the workspace (owner request)" },
});

/** Actions that may run without a reason (system restore paths keep working). */
const REASON_OPTIONAL: ReadonlySet<TenantAction> = new Set(["restore"]);

/** Days a workspace stays suspended before the daily job archives it. */
export function archiveAfterDays(env: Record<string, string | undefined> = process.env) {
  const v = env.TENANT_ARCHIVE_AFTER_DAYS;
  return v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : 90;
}

/** CON-003: cooling-off between scheduling deletion and carrying it out (todov1/23 §1: 30 days). */
export function deletionCoolingOffDays(env: Record<string, string | undefined> = process.env) {
  const v = env.TENANT_DELETION_COOLING_OFF_DAYS;
  return v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : 30;
}

/** A transaction client (or the client itself) with the two models a transition writes. */
export type LifecycleTx = Pick<typeof prisma, "tenant" | "stateTransition">;
type Tx = LifecycleTx;
type Db = Pick<typeof prisma, "tenant" | "stateTransition" | "$transaction">;

export type TransitionInput = { tenantId: string; action: TenantAction; reason: string | null; actorId: string; now?: Date };

/** The status columns written for a move into `to`. */
export type StatusData = { status: TenantStatus; suspendedAt?: Date | null; archivedAt?: Date | null; deletionDueAt?: Date | null; statusReason: string | null };

export function statusData(to: TenantStatus, reason: string | null, now: Date, coolingOffDays = deletionCoolingOffDays()): StatusData {
  switch (to) {
    case "SUSPENDED":
      return { status: to, suspendedAt: now, archivedAt: null, deletionDueAt: null, statusReason: reason };
    case "ARCHIVED":
      // Coming back from PENDING_DELETION keeps the original archive date.
      return { status: to, archivedAt: now, deletionDueAt: null, statusReason: reason };
    case "PENDING_DELETION":
      return { status: to, deletionDueAt: new Date(now.getTime() + coolingOffDays * 86_400_000), statusReason: reason };
    case "ACTIVE":
      return { status: to, suspendedAt: null, archivedAt: null, deletionDueAt: null, statusReason: reason };
  }
}

/**
 * Apply a transition inside the caller's transaction (used by the four-eyes
 * approval so the approval and the change commit together). Call
 * invalidateTenant() after the transaction commits.
 */
export async function applyTenantTransitionTx(tx: Tx, input: TransitionInput) {
  const now = input.now ?? new Date();
  const tenant = await tx.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true, status: true, archivedAt: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const to = tenantMachine.next(tenant.status, input.action);
  // TEN-004: once the purge has started the workspace can no longer be kept.
  if (input.action === "cancel_deletion") await assertDeletionNotRunning(tenant.id, now);
  if (!REASON_OPTIONAL.has(input.action) && !input.reason?.trim()) {
    throw new DomainError(400, "validation_error", "Give a reason for this change.");
  }
  const reason = input.reason?.trim() || null;
  const data = statusData(to, reason, now);
  if (input.action === "cancel_deletion" && tenant.archivedAt) data.archivedAt = tenant.archivedAt;
  const row = await tx.tenant.update({ where: { id: tenant.id }, data });
  await recordTransition(tx, { tenantId: tenant.id, aggregateType: "Tenant", aggregateId: tenant.id, action: input.action, fromState: tenant.status, toState: to, actorId: input.actorId, reason });
  return row;
}

export async function applyTenantTransition(input: TransitionInput, db: Db = prisma) {
  const updated = await db.$transaction((tx) => applyTenantTransitionTx(tx, input));
  invalidateTenant(input.tenantId);
  return updated;
}

/**
 * CON-003: console read-only switch. Independent of the status machine: an
 * ACTIVE workspace can be made read-only (writes refused by the Prisma guard,
 * reading and export still work). Logged as aggregate "TenantAccess".
 */
export async function setTenantReadOnlyTx(tx: Tx, input: { tenantId: string; readOnly: boolean; reason: string; actorId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const reason = input.reason.trim();
  if (!reason) throw new DomainError(400, "validation_error", "Give a reason for this change.");
  const tenant = await tx.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true, status: true, readOnlyAt: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  if (tenant.status !== "ACTIVE") {
    throw new DomainError(409, "invalid_transition", "Only an active workspace can be switched between read-only and full access.");
  }
  if (input.readOnly === !!tenant.readOnlyAt) {
    throw new DomainError(409, "invalid_transition", input.readOnly ? "The workspace is already read-only." : "The workspace already has full access.");
  }
  const row = await tx.tenant.update({ where: { id: tenant.id }, data: { readOnlyAt: input.readOnly ? now : null } });
  await recordTransition(tx, {
    tenantId: tenant.id,
    aggregateType: "TenantAccess",
    aggregateId: tenant.id,
    action: input.readOnly ? "set_read_only" : "clear_read_only",
    fromState: tenant.readOnlyAt ? "READ_ONLY" : "FULL",
    toState: input.readOnly ? "READ_ONLY" : "FULL",
    actorId: input.actorId,
    reason,
  });
  return row;
}

/** Daily job: workspaces suspended for longer than the archive window are archived. */
export async function archiveLongSuspended(now = new Date(), days = archiveAfterDays()) {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const due = await prisma.tenant.findMany({ where: { status: "SUSPENDED", suspendedAt: { lt: cutoff } }, select: { id: true }, take: 500 });
  let archived = 0;
  for (const t of due) {
    await applyTenantTransition({ tenantId: t.id, action: "archive", reason: `Suspended for more than ${days} days`, actorId: "system:tenant-lifecycle", now });
    archived++;
  }
  return { archived };
}
