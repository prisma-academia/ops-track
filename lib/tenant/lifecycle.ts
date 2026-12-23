import type { TenantStatus } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { invalidateTenant } from "./gate-cache";

/**
 * TEN-002 (L1): the workspace's own status, set by the platform or by the
 * system. (Subscription states live in lib/billing/lifecycle.ts.) Every change
 * names a reason, stamps the tenant and is written to the transition log.
 * Worker-safe: no next/* imports; callers revoke sessions where needed.
 */
export type TenantAction = "suspend" | "archive" | "restore";

export const tenantMachine = defineMachine<TenantStatus, TenantAction>("tenant", {
  suspend: { from: ["ACTIVE"], to: "SUSPENDED", label: "Suspend the workspace" },
  archive: { from: ["ACTIVE", "SUSPENDED"], to: "ARCHIVED", label: "Archive the workspace" },
  restore: { from: ["SUSPENDED", "ARCHIVED"], to: "ACTIVE", label: "Restore the workspace" },
});

/** Days a workspace stays suspended before the daily job archives it. */
export function archiveAfterDays(env: Record<string, string | undefined> = process.env) {
  const v = env.TENANT_ARCHIVE_AFTER_DAYS;
  return v && /^\d+$/.test(v) && Number(v) > 0 ? Number(v) : 90;
}

type Db = Pick<typeof prisma, "tenant" | "stateTransition" | "$transaction">;

export async function applyTenantTransition(
  input: { tenantId: string; action: TenantAction; reason: string | null; actorId: string; now?: Date },
  db: Db = prisma,
) {
  const now = input.now ?? new Date();
  const tenant = await db.tenant.findUnique({ where: { id: input.tenantId }, select: { id: true, status: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
  const to = tenantMachine.next(tenant.status, input.action);
  if (input.action !== "restore" && !input.reason?.trim()) {
    throw new DomainError(400, "validation_error", "Give a reason for this change.");
  }
  const reason = input.reason?.trim() || null;
  const data =
    to === "SUSPENDED"
      ? { status: to, suspendedAt: now, archivedAt: null, statusReason: reason }
      : to === "ARCHIVED"
        ? { status: to, archivedAt: now, statusReason: reason }
        : { status: to, suspendedAt: null, archivedAt: null, statusReason: reason };
  const updated = await db.$transaction(async (tx) => {
    const row = await tx.tenant.update({ where: { id: tenant.id }, data });
    await recordTransition(tx, { tenantId: tenant.id, aggregateType: "Tenant", aggregateId: tenant.id, action: input.action, fromState: tenant.status, toState: to, actorId: input.actorId, reason });
    return row;
  });
  invalidateTenant(tenant.id);
  return updated;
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
