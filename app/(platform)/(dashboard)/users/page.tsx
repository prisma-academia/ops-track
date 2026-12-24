import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { staffRoleLabel } from "@/lib/auth/staff-roles";
import { PlatformUsersDashboard } from "./users-dashboard";
import { consoleRoleDrift } from "@/lib/auth/console-role-drift";
import { ConsoleRoleDriftCard } from "./role-drift-card";

export default async function PlatformUsersPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_USERS_READ.key);
  
  const canInvite = hasPermission(actor, PERMISSIONS.PLATFORM_USERS_WRITE.key);

  const users = await prisma.platformUser.findMany({
    orderBy: { createdAt: "asc" },
    take: 200,
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
      status: true,
      isSuperAdmin: true,
      staffRole: true,
      lastLoginAt: true,
    },
  });

  // ID-007: staff whose permissions no longer match their role or template.
  const drift = await consoleRoleDrift();

  const driftBy = new Map(drift.rows.map((r) => [r.userId, r]));
  const rows = users.map((u) => {
    const d = driftBy.get(u.id);
    // ID-007 follow-up: the role check column (owners hold everything; custom roles and inactive staff are not compared).
    const roleCheck = d
      ? d.state === "template_removed"
        ? ({ state: "template_removed" } as const)
        : ({ state: "drift", added: d.added.length, missing: d.missing.length } as const)
      : u.isSuperAdmin || u.staffRole === "CUSTOM" || u.status !== "ACTIVE"
        ? ({ state: "n/a" } as const)
        : ({ state: "matches" } as const);
    return {
      ...u,
      roleLabel: staffRoleLabel(u.staffRole, u.isSuperAdmin),
      lastLoginAt: u.lastLoginAt?.toISOString() ?? null,
      roleCheck,
    };
  });

  return (
    <div className="space-y-6">
      <ConsoleRoleDriftCard rows={drift.rows} canWrite={canInvite} />
      <PlatformUsersDashboard
        initialUsers={rows}
        canInvite={canInvite}
      />
    </div>
  );
}
