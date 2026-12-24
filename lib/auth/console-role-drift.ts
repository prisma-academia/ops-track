import { prisma } from "@/lib/db/client";
import { ALL_PLATFORM_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { STAFF_ROLE_INFO, staffRoleLabel } from "@/lib/auth/staff-roles";
import { permissionDrift, permissionLabel } from "@/lib/auth/role-drift";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { assertCanChangeGrants } from "@/lib/auth/grant-policy";
import type { PlatformActor } from "@/lib/auth/permissions";
import { setPlatformUserPermissions } from "@/lib/platform/staff-admin";

/**
 * ID-007 (US-2.6) for console staff: who no longer matches the role they were
 * given. Two sources, in this order:
 *
 *  1. the console role template last applied (`PlatformUser.roleTemplateId`,
 *     recorded by apply-role since this change), or
 *  2. the named staff role (CON-001), whose permission set lives in code, so a
 *     release that changes a role's set shows up here.
 *
 * Owners (super admins) hold everything and CUSTOM has no set, so neither can
 * drift. Read-only: re-applying goes through the existing apply-role (step-up,
 * grant policy) or set-role (four-eyes) actions on the staff member's page.
 * Copy-at-assignment is unchanged. Platform context.
 */
export type ConsoleDriftRow = {
  userId: string;
  name: string;
  email: string;
  source: "template" | "staff_role";
  role: { id: string | null; name: string } | null;
  state: "drift" | "template_removed";
  added: Array<{ key: string; label: string }>;
  missing: Array<{ key: string; label: string }>;
};

export async function consoleRoleDrift() {
  const users = await prisma.platformUser.findMany({
    where: { status: "ACTIVE", isSuperAdmin: false },
    select: { id: true, email: true, firstName: true, lastName: true, permissions: true, staffRole: true, roleTemplateId: true },
    orderBy: [{ firstName: "asc" }, { email: "asc" }],
    take: 500,
  });
  const templateIds = [...new Set(users.map((u) => u.roleTemplateId).filter((x): x is string => !!x))];
  const templates = templateIds.length
    ? await prisma.roleTemplate.findMany({ where: { id: { in: templateIds }, scope: "PLATFORM" }, select: { id: true, name: true, permissions: true } })
    : [];
  const byId = new Map(templates.map((t) => [t.id, t]));
  const platformKeys = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);

  const rows: ConsoleDriftRow[] = [];
  let inLine = 0;
  let custom = 0;
  for (const u of users) {
    const name = [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email;
    let expected: readonly string[] | null = null;
    let role: ConsoleDriftRow["role"] = null;
    let source: ConsoleDriftRow["source"] = "staff_role";
    if (u.roleTemplateId) {
      source = "template";
      const t = byId.get(u.roleTemplateId);
      if (!t) {
        rows.push({ userId: u.id, name, email: u.email, source, role: null, state: "template_removed", added: [], missing: [] });
        continue;
      }
      // Same filter apply-role uses: only console keys are copied.
      expected = t.permissions.filter((p) => platformKeys.has(p));
      role = { id: t.id, name: t.name };
    } else {
      expected = STAFF_ROLE_INFO[u.staffRole].permissions;
      role = { id: null, name: staffRoleLabel(u.staffRole) };
    }
    if (!expected) {
      custom++;
      continue;
    }
    const diff = permissionDrift(expected, u.permissions);
    if (!diff.added.length && !diff.missing.length) {
      inLine++;
      continue;
    }
    rows.push({
      userId: u.id, name, email: u.email, source, role, state: "drift",
      added: diff.added.map((key) => ({ key, label: permissionLabel(key) })),
      missing: diff.missing.map((key) => ({ key, label: permissionLabel(key) })),
    });
  }
  return { rows, counts: { drifted: rows.length, inLine, custom } };
}

/** ID-007 follow-up: the most console staff re-applied in one request. */
export const CONSOLE_BULK_REAPPLY_MAX = 100;

type DriftExpect = { added: string[]; missing: string[] };
const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().every((k, i) => k === [...b].sort()[i]);

/**
 * ID-007 follow-up: re-apply the recorded template, or the named role's preset,
 * to several console staff at once ("Re-apply all" on the users list). Each
 * item carries the difference the admin was shown; an item whose difference
 * changed meanwhile is refused (role_drift_changed) and the rest still apply.
 * Each change goes through the grant policy and is audited
 * platform_user.reapply_role. The named role is not changed (re-applying its
 * own preset keeps it), so no second approver is needed; the caller asks for a
 * fresh code. Copy-at-assignment is unchanged. Platform context.
 */
export async function reapplyConsoleRoles(input: {
  actor: PlatformActor;
  items: Array<{ userId: string; expect: DriftExpect }>;
  meta: { ip: string | null; userAgent: string | null };
}) {
  if (input.items.length > CONSOLE_BULK_REAPPLY_MAX) throw new DomainError(400, "validation_error", `Re-apply at most ${CONSOLE_BULK_REAPPLY_MAX} people at a time.`);
  const platformKeys = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);
  const results: Array<{ userId: string; ok: true } | { userId: string; ok: false; code: string; message: string }> = [];
  for (const item of input.items) {
    try {
      const u = await prisma.platformUser.findFirst({
        where: { id: item.userId },
        select: { id: true, status: true, isSuperAdmin: true, permissions: true, staffRole: true, roleTemplateId: true },
      });
      if (!u || u.status !== "ACTIVE") throw new DomainError(404, "not_found", "Staff member not found or not active.");
      if (u.isSuperAdmin) throw new DomainError(409, "role_drift_changed", "Owners hold every permission; nothing to re-apply.");
      let expected: string[] | null;
      let roleName: string;
      if (u.roleTemplateId) {
        const t = await prisma.roleTemplate.findFirst({ where: { id: u.roleTemplateId, scope: "PLATFORM" }, select: { name: true, permissions: true } });
        if (!t) throw new DomainError(409, "role_not_recorded", "The role template was removed. Choose a role on their page instead.");
        expected = t.permissions.filter((p) => platformKeys.has(p));
        roleName = t.name;
      } else {
        const preset = STAFF_ROLE_INFO[u.staffRole].permissions;
        expected = preset ? [...preset] : null;
        roleName = staffRoleLabel(u.staffRole);
      }
      if (!expected) throw new DomainError(409, "role_not_recorded", "A custom role has no set to re-apply. Choose a role on their page instead.");
      const now = permissionDrift(expected, u.permissions);
      if (!sameKeys(now.added, item.expect.added) || !sameKeys(now.missing, item.expect.missing)) {
        throw new DomainError(409, "role_drift_changed", "This person's permissions or their role changed since you looked. Refresh and check the difference again.");
      }
      assertCanChangeGrants({
        actor: { userId: input.actor.userId, privileged: input.actor.isSuperAdmin, held: input.actor.permissions },
        targetId: u.id,
        targetPrivileged: u.isSuperAdmin,
        before: u.permissions,
        after: expected,
      });
      await setPlatformUserPermissions(u.id, expected, u.isSuperAdmin, u.roleTemplateId ?? undefined);
      await audit({
        actorType: "PLATFORM_USER",
        actorId: input.actor.userId,
        action: "platform_user.reapply_role",
        tenantId: null,
        targetType: "PlatformUser",
        targetId: u.id,
        before: { permissions: u.permissions } as object,
        after: { permissions: expected, role: roleName, source: u.roleTemplateId ? "template" : "staff_role", removed: now.added, restored: now.missing } as object,
        ip: input.meta.ip,
        userAgent: input.meta.userAgent,
      });
      results.push({ userId: u.id, ok: true });
    } catch (err) {
      if (!(err instanceof Error) || !("status" in err)) throw err;
      const e = err as Error & { code?: string };
      results.push({ userId: item.userId, ok: false, code: e.code ?? "forbidden", message: e.message });
    }
  }
  return { applied: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}
