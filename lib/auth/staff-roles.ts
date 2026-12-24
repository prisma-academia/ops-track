import { ALL_PLATFORM_PERMISSION_KEYS, PERMISSIONS, type PermissionKey } from "@/lib/auth/permissions";

/**
 * CON-001: named console staff roles (todov1/22 §2.1). Assigning a role copies
 * its permission set onto the staff member (copy-at-assignment, like role
 * templates); the existing permission checks then enforce it. OWNER is the
 * super admin. Editing permissions by hand turns the role into CUSTOM.
 */
export const ASSIGNABLE_STAFF_ROLES = ["OWNER", "OPS_ADMIN", "BILLING", "SUPPORT", "COMMS", "READ_ONLY"] as const;
export const STAFF_ROLES = [...ASSIGNABLE_STAFF_ROLES, "CUSTOM"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

const P = PERMISSIONS;

export const STAFF_ROLE_INFO: Record<StaffRole, { label: string; description: string; permissions: readonly PermissionKey[] | null }> = {
  OWNER: { label: "Owner", description: "Everything, including staff, security settings and pricing.", permissions: ALL_PLATFORM_PERMISSION_KEYS },
  OPS_ADMIN: {
    label: "Ops admin",
    description: "Tenant lifecycle, subscriptions, announcements, health and jobs. No staff or pricing changes.",
    permissions: [P.PLATFORM_TENANTS_READ.key, P.PLATFORM_TENANTS_WRITE.key, P.PLATFORM_SETTINGS_WRITE.key, P.PLATFORM_ACTIVITY_READ.key, P.PLATFORM_BILLING_READ.key, P.PLATFORM_USERS_READ.key, P.PLATFORM_ROLES_READ.key],
  },
  BILLING: {
    label: "Billing",
    description: "Plans, invoices, credits and payment exceptions. Can view tenants.",
    permissions: [P.PLATFORM_BILLING_READ.key, P.PLATFORM_BILLING_WRITE.key, P.PLATFORM_TENANTS_READ.key, P.PLATFORM_ACTIVITY_READ.key],
  },
  SUPPORT: {
    label: "Support",
    description: "Views tenants and the audit log to help customers. Cannot change anything.",
    permissions: [P.PLATFORM_TENANTS_READ.key, P.PLATFORM_ACTIVITY_READ.key],
  },
  COMMS: {
    label: "Comms",
    description: "Announcements and the What's new feed. Can view tenants.",
    permissions: [P.PLATFORM_TENANTS_READ.key, P.PLATFORM_SETTINGS_WRITE.key],
  },
  READ_ONLY: {
    label: "Read-only / auditor",
    description: "Sees dashboards, tenants, billing, staff and the audit log. Cannot change anything.",
    permissions: [P.PLATFORM_TENANTS_READ.key, P.PLATFORM_BILLING_READ.key, P.PLATFORM_USERS_READ.key, P.PLATFORM_ROLES_READ.key, P.PLATFORM_ACTIVITY_READ.key],
  },
  CUSTOM: { label: "Custom", description: "Permissions picked one by one.", permissions: null },
};

export function staffRoleLabel(role: StaffRole | null | undefined, isSuperAdmin = false): string {
  if (isSuperAdmin) return STAFF_ROLE_INFO.OWNER.label;
  return STAFF_ROLE_INFO[role ?? "CUSTOM"].label;
}

/** The role whose permission set is exactly `permissions`, else CUSTOM. Super admins are OWNER. */
export function roleForPermissions(permissions: readonly string[], isSuperAdmin: boolean): StaffRole {
  if (isSuperAdmin) return "OWNER";
  const have = new Set(permissions);
  for (const role of ASSIGNABLE_STAFF_ROLES) {
    if (role === "OWNER") continue;
    const set = STAFF_ROLE_INFO[role].permissions!;
    if (set.length === have.size && set.every((p) => have.has(p))) return role;
  }
  return "CUSTOM";
}
