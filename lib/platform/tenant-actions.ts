import type { TenantStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { applyTenantTransitionTx, setTenantReadOnlyTx, tenantMachine, type TenantAction } from "@/lib/tenant/lifecycle";
import { invalidateTenant } from "@/lib/tenant/gate-cache";
import { requestApproval, type ApprovalKind } from "./four-eyes";
import { enqueueBillingNotice, type BillingNotice } from "@/lib/billing/comms";

/**
 * CON-003: lifecycle actions offered on the console's tenant 360 view
 * (todov1/22 §2.2). Each status action follows the tenant machine
 * (lib/tenant/lifecycle.ts); every one needs a reason; destructive ones go
 * through four-eyes approval instead of running at once.
 */
export const CONSOLE_TENANT_ACTIONS = ["suspend", "restore", "archive", "schedule_deletion", "cancel_deletion", "set_read_only", "clear_read_only"] as const;
export type ConsoleTenantAction = (typeof CONSOLE_TENANT_ACTIONS)[number];

type ActionInfo = {
  label: string;
  description: string;
  /** Needs a second staff member to approve. */
  fourEyes: boolean;
  /** Shown in red; the dialog asks the user to type the workspace slug. */
  destructive: boolean;
  /** Ends every signed-in session of the workspace. */
  revokesSessions: boolean;
};

export const CONSOLE_ACTION_INFO: Record<ConsoleTenantAction, ActionInfo> = {
  suspend: { label: "Suspend", description: "Blocks sign-in and every API for the workspace and its customer portal.", fourEyes: false, destructive: false, revokesSessions: true },
  restore: { label: "Restore", description: "Gives the workspace full access again.", fourEyes: false, destructive: false, revokesSessions: false },
  archive: { label: "Archive", description: "Closes the workspace. Data is kept and it can be restored.", fourEyes: false, destructive: false, revokesSessions: true },
  schedule_deletion: {
    label: "Schedule deletion",
    description: "Starts the cooling-off window before the workspace is deleted. A second staff member must approve.",
    fourEyes: true,
    destructive: true,
    revokesSessions: false,
  },
  cancel_deletion: { label: "Cancel deletion", description: "Stops the scheduled deletion; the workspace goes back to archived.", fourEyes: false, destructive: false, revokesSessions: false },
  set_read_only: { label: "Make read-only", description: "Staff can still sign in, read and export, but nothing can be changed.", fourEyes: false, destructive: false, revokesSessions: false },
  clear_read_only: { label: "End read-only", description: "Lets the workspace make changes again.", fourEyes: false, destructive: false, revokesSessions: false },
};

/**
 * CON-003: the notice each console action sends the workspace owners (e-mail
 * and in-app, through the outbox in the same transaction). The staff reason
 * is internal and is not included. cancel_deletion goes back to archived, so
 * owners are told when it is restored, not at this step.
 */
export const OWNER_NOTICE: Partial<Record<ConsoleTenantAction, BillingNotice>> = {
  suspend: "workspace_suspended",
  archive: "workspace_archived",
  restore: "workspace_restored",
  set_read_only: "workspace_read_only",
  clear_read_only: "workspace_read_only_ended",
};

const FOUR_EYES_KIND: Partial<Record<ConsoleTenantAction, ApprovalKind>> = { schedule_deletion: "tenant.schedule_deletion" };

/** Pure: the actions the console offers for a workspace in this state. */
export function consoleActionsFor(status: TenantStatus, readOnly: boolean): ConsoleTenantAction[] {
  return CONSOLE_TENANT_ACTIONS.filter((a) => {
    if (a === "set_read_only") return status === "ACTIVE" && !readOnly;
    if (a === "clear_read_only") return status === "ACTIVE" && readOnly;
    return tenantMachine.can(status, a as TenantAction);
  });
}

export type ConsoleActionResult =
  | { outcome: "done"; action: ConsoleTenantAction; before: { status: TenantStatus; readOnly: boolean }; after: { status: TenantStatus; readOnly: boolean } }
  | { outcome: "approval_requested"; action: ConsoleTenantAction; approvalId: string; expiresAt: Date };

export async function runConsoleTenantAction(input: {
  tenantId: string;
  action: ConsoleTenantAction;
  reason: string;
  /** Typed workspace slug, required for destructive actions. */
  confirm?: string | null;
  actorId: string;
  now?: Date;
}): Promise<ConsoleActionResult> {
  const reason = input.reason.trim();
  if (!reason) throw new DomainError(400, "validation_error", "Give a reason for this change.");
  const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true, slug: true, status: true, readOnlyAt: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const info = CONSOLE_ACTION_INFO[input.action];
  if (!consoleActionsFor(tenant.status, !!tenant.readOnlyAt).includes(input.action)) {
    // Let the machine word the refusal where it can.
    if (input.action !== "set_read_only" && input.action !== "clear_read_only") tenantMachine.next(tenant.status, input.action);
    throw new DomainError(409, "invalid_transition", `Can't ${info.label.toLowerCase()} while the workspace is ${tenant.status.toLowerCase().replace(/_/g, " ")}.`);
  }
  if (info.destructive && (input.confirm ?? "").trim().toLowerCase() !== tenant.slug.toLowerCase()) {
    throw new DomainError(400, "confirmation_mismatch", `Type the workspace address "${tenant.slug}" to confirm.`);
  }

  const kind = FOUR_EYES_KIND[input.action];
  if (kind) {
    const approval = await requestApproval({ kind, tenantId: tenant.id, targetType: "Tenant", targetId: tenant.id, payload: { action: input.action, fromStatus: tenant.status }, reason, requestedById: input.actorId, now: input.now });
    return { outcome: "approval_requested", action: input.action, approvalId: approval.id, expiresAt: approval.expiresAt };
  }

  const before = { status: tenant.status, readOnly: !!tenant.readOnlyAt };
  const now = input.now ?? new Date();
  const notice = OWNER_NOTICE[input.action];
  const row = await prisma.$transaction(async (tx) => {
    const updated = await (input.action === "set_read_only" || input.action === "clear_read_only"
      ? setTenantReadOnlyTx(tx, { tenantId: tenant.id, readOnly: input.action === "set_read_only", reason, actorId: input.actorId, now })
      : applyTenantTransitionTx(tx, { tenantId: tenant.id, action: input.action as TenantAction, reason, actorId: input.actorId, now }));
    if (notice) await enqueueBillingNotice(tx, tenant.id, notice, {}, `console:${input.action}:${tenant.id}:${now.toISOString()}`);
    return updated;
  });
  invalidateTenant(tenant.id);
  return { outcome: "done", action: input.action, before, after: { status: row.status, readOnly: !!row.readOnlyAt } };
}
