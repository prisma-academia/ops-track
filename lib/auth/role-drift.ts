import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { ALL_PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { canManageFleetUsers, canManageStationUsers, canWriteFleetUsers, canWriteStationUsers, type MembershipMode } from "@/lib/auth/membership";
import { applyTenantRole, expectedPermissions } from "@/lib/auth/role-apply";

/**
 * ID-007 (US-2.6): users whose permissions differ from the role template they
 * were given. Assignment stays copy-at-assignment (AGENTS.md): editing a
 * template never changes users. This report shows the gap and lets an admin
 * re-apply the template to one user at a time, deliberately, after seeing the
 * diff.
 */

export type DriftDiff = { added: string[]; missing: string[] };

/** Pure: what the user holds beyond the template (added) and what the template grants that the user lacks (missing). */
export function permissionDrift(expected: readonly string[], actual: readonly string[]): DriftDiff {
  const e = new Set(expected);
  const a = new Set(actual);
  return {
    added: [...a].filter((k) => !e.has(k)).sort(),
    missing: [...e].filter((k) => !a.has(k)).sort(),
  };
}

const LABEL = new Map<string, string>(ALL_PERMISSIONS.map((p) => [p.key as string, p.description]));
export const permissionLabel = (key: string) => LABEL.get(key) ?? key;

export type DriftRow = {
  userId: string;
  name: string;
  email: string;
  module: MembershipMode;
  role: { id: string; name: string } | null;
  /** "drift": differs from the template; "template_removed": the template was deleted since. */
  state: "drift" | "template_removed";
  added: Array<{ key: string; label: string }>;
  missing: Array<{ key: string; label: string }>;
  canReapply: boolean;
};

function modesFor(actor: TenantActor, only?: MembershipMode): MembershipMode[] {
  const modes: MembershipMode[] = [];
  if (canManageStationUsers(actor)) modes.push("STATION");
  if (canManageFleetUsers(actor)) modes.push("FLEET");
  return only ? modes.filter((m) => m === only) : modes;
}

export async function roleDriftReport(actor: TenantActor, opts: { module?: MembershipMode } = {}) {
  const modes = modesFor(actor, opts.module);
  if (modes.length === 0) throw new DomainError(403, "forbidden", "You can't see this workspace's users.");

  const users = await prisma.tenantUser.findMany({
    where: {
      tenantId: actor.tenantId,
      isOwner: false,
      status: "ACTIVE",
      // Station admins scoped to an organisation only see its users.
      ...(actor.organizationId && !canManageFleetUsers(actor) ? { organizationId: actor.organizationId } : {}),
    },
    select: {
      id: true, email: true, firstName: true, lastName: true, activeModules: true,
      stationPermissions: true, fleetPermissions: true, stationRoleTemplateId: true, fleetRoleTemplateId: true,
    },
    orderBy: [{ firstName: "asc" }, { email: "asc" }],
  });
  const templateIds = [...new Set(users.flatMap((u) => [u.stationRoleTemplateId, u.fleetRoleTemplateId]).filter((x): x is string => !!x))];
  const templates = await prisma.roleTemplate.findMany({
    where: { id: { in: templateIds }, scope: "TENANT", tenantId: actor.tenantId },
    select: { id: true, name: true, module: true, permissions: true },
  });
  const byId = new Map(templates.map((t) => [t.id, t]));
  const canWrite = { STATION: canWriteStationUsers(actor), FLEET: canWriteFleetUsers(actor) } as const;

  const rows: DriftRow[] = [];
  let inLine = 0;
  let unassigned = 0;
  for (const u of users) {
    for (const mode of modes) {
      if (!u.activeModules.includes(mode)) continue;
      const templateId = mode === "STATION" ? u.stationRoleTemplateId : u.fleetRoleTemplateId;
      const actual = mode === "STATION" ? u.stationPermissions : u.fleetPermissions;
      const name = [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;
      if (!templateId) {
        if (actual.length) unassigned++;
        continue;
      }
      const t = byId.get(templateId);
      if (!t || t.module !== mode) {
        rows.push({ userId: u.id, name, email: u.email, module: mode, role: null, state: "template_removed", added: [], missing: [], canReapply: false });
        continue;
      }
      const diff = permissionDrift(expectedPermissions(t.permissions, mode), actual);
      if (diff.added.length === 0 && diff.missing.length === 0) {
        inLine++;
        continue;
      }
      rows.push({
        userId: u.id, name, email: u.email, module: mode, role: { id: t.id, name: t.name }, state: "drift",
        added: diff.added.map((key) => ({ key, label: permissionLabel(key) })),
        missing: diff.missing.map((key) => ({ key, label: permissionLabel(key) })),
        canReapply: canWrite[mode] && u.id !== actor.userId,
      });
    }
  }
  return { rows, counts: { drifted: rows.length, inLine, unassigned }, modes };
}

/**
 * Re-apply the remembered template to one user in one module. The caller sends
 * the diff it showed (`expect`), so a template or user edited in between is
 * refused (409 role_drift_changed) instead of applying something unseen.
 */
export async function reapplyRole(input: {
  actor: TenantActor;
  userId: string;
  module: MembershipMode;
  expect: DriftDiff;
  meta: { ip: string | null; userAgent: string | null };
}) {
  const u = await prisma.tenantUser.findFirst({
    where: { id: input.userId, tenantId: input.actor.tenantId },
    select: { id: true, stationPermissions: true, fleetPermissions: true, stationRoleTemplateId: true, fleetRoleTemplateId: true },
  });
  if (!u) throw new DomainError(404, "not_found", "User not found.");
  const templateId = input.module === "STATION" ? u.stationRoleTemplateId : u.fleetRoleTemplateId;
  if (!templateId) throw new DomainError(409, "role_not_recorded", "No role template is recorded for this user. Choose a role on their page instead.");
  const t = await prisma.roleTemplate.findFirst({ where: { id: templateId, tenantId: input.actor.tenantId, scope: "TENANT" }, select: { permissions: true, module: true } });
  if (!t || t.module !== input.module) throw new DomainError(409, "role_not_recorded", "The role template was removed. Choose a role on their page instead.");
  const now = permissionDrift(expectedPermissions(t.permissions, input.module), input.module === "STATION" ? u.stationPermissions : u.fleetPermissions);
  const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((k, i) => k === [...b].sort()[i]);
  if (!same(now.added, input.expect.added) || !same(now.missing, input.expect.missing)) {
    throw new DomainError(409, "role_drift_changed", "This user's permissions or their role changed since you looked. Refresh and check the difference again.");
  }
  const r = await applyTenantRole({ actor: input.actor, targetId: u.id, roleTemplateId: templateId, meta: input.meta, action: "tenant_user.reapply_role" });
  return { ...r, removed: now.added, restored: now.missing };
}

export const BULK_REAPPLY_MAX = 100;

/**
 * ID-007: re-apply recorded roles to several users at once (the drift page's
 * "Re-apply all"). Each item carries the diff the admin was shown and goes
 * through `reapplyRole` on its own, so each is checked, applied and audited
 * separately; one refused item does not stop the others.
 */
export async function reapplyRoles(input: {
  actor: TenantActor;
  items: Array<{ userId: string; module: MembershipMode; expect: DriftDiff }>;
  meta: { ip: string | null; userAgent: string | null };
}) {
  if (input.items.length > BULK_REAPPLY_MAX) throw new DomainError(400, "validation_error", `Re-apply at most ${BULK_REAPPLY_MAX} people at a time.`);
  const results: Array<{ userId: string; module: MembershipMode; ok: true } | { userId: string; module: MembershipMode; ok: false; code: string; message: string }> = [];
  for (const item of input.items) {
    try {
      await reapplyRole({ actor: input.actor, userId: item.userId, module: item.module, expect: item.expect, meta: input.meta });
      results.push({ userId: item.userId, module: item.module, ok: true });
    } catch (err) {
      // Expected refusals (DomainError, AuthError) are reported per item; anything else is a real failure.
      if (!(err instanceof Error) || !("status" in err)) throw err;
      const e = err as Error & { code?: string };
      results.push({ userId: item.userId, module: item.module, ok: false, code: e.code ?? "forbidden", message: e.message });
    }
  }
  return { applied: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}
