import { prisma } from "@/lib/db/client";
import { ALL_PLATFORM_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { STAFF_ROLE_INFO, staffRoleLabel } from "@/lib/auth/staff-roles";
import { permissionDrift, permissionLabel } from "@/lib/auth/role-drift";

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
