import { canonicalPermissions } from "@/lib/auth/permission-merge";
import { cache } from "react";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { clientIpFrom } from "@/lib/net/client-ip";
import { consoleGate } from "@/lib/auth/console-access";
import { loadTenantGate } from "@/lib/tenant/gate-cache";
import { gateDecision } from "@/lib/tenant/gate";
import { moduleInPlan, planEntitlements } from "@/lib/tenant/entitlements";
import { prisma } from "@/lib/db/client";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { enterContext, IMPERSONATION_READ_ONLY } from "@/lib/db/tenant-context";
import { checkImpersonation, impersonationContext } from "@/lib/auth/impersonation-session";

/**
 * ARCH-010: layout and page both call requireTenantPage in one render; these
 * memo the session and user lookups for that render only (React cache), so a
 * page costs one of each instead of one per caller.
 */
const sessionFor = cache((token: string | null | undefined) => getSession(token));
const tenantUserById = cache((id: string) => prisma.tenantUser.findUnique({ where: { id } }));
import { resolveClientLogin } from "@/lib/auth/client-actor";
import {
  hasPermission,
  type PermissionKey,
  type PlatformActor,
  type TenantActor,
  type ClientActor,
} from "@/lib/auth/permissions";

/**
 * Redirect-based page mirrors of the API guards in `lib/auth/guards.ts`.
 *
 * API guards throw `AuthError`; server components/layouts cannot surface that
 * as a useful response, so these validate the session the same way (revoked /
 * expired via `getSession`, user status, scope) and `redirect()` instead.
 * They bind the Prisma tenant context (`enterContext`) just like the API
 * guards, so callers can query immediately after. Fail-closed.
 */

/**
 * `allowMfaEnrolment` is for the layout and My security only: every other
 * page sends staff the two-step policy applies to (CON-001) to set it up.
 */
export async function requirePlatformPage(
  permission?: PermissionKey,
  opts: { allowMfaEnrolment?: boolean } = {}
): Promise<PlatformActor> {
  const session = await getSession(await readSessionToken("PLATFORM"));
  if (!session || session.userType !== "PLATFORM") redirect("/auth/login");
  if (session.scope === "MFA_PENDING") redirect("/auth/mfa");
  if (session.scope === "MUST_CHANGE_PASSWORD") {
    redirect("/auth/change-password");
  }
  enterContext({ mode: "platform", tenantId: null });
  const user = await prisma.platformUser.findUnique({
    where: { id: session.userId },
  });
  if (!user || user.status !== "ACTIVE") redirect("/auth/login");
  // CON-001: outside the allowlist the console does not exist (no redirect loop via login).
  const gate = await consoleGate(user, clientIpFrom(await headers()), opts);
  if (!gate.ok && gate.reason === "ip_blocked") notFound();
  if (!gate.ok) redirect("/security?enrol=required");

  const actor: PlatformActor = {
    kind: "platform",
    userId: user.id,
    isSuperAdmin: user.isSuperAdmin,
    permissions: new Set(user.permissions),
  };
  if (permission && !hasPermission(actor, permission)) redirect("/dashboard?error=unauthorized");
  return actor;
}

export async function requireTenantPage(
  permission?: PermissionKey,
  module?: "FLEET" | "STATION"
): Promise<TenantActor> {
  const session = await sessionFor(await readSessionToken("TENANT"));
  if (!session || session.userType !== "TENANT" || !session.tenantId) {
    redirect("/admin/auth/login");
  }
  // ID-005: password accepted, authenticator code still to come.
  if (session.scope === "MFA_PENDING") redirect("/admin/auth/mfa");
  if (session.scope === "MUST_CHANGE_PASSWORD") {
    redirect("/admin/auth/change-password");
  }
  // ID-008: support ("view as") sessions end with their log and stay view-only on pages too.
  const support = await checkImpersonation(session);
  if (support && "ended" in support) redirect("/admin/auth/login?error=support_ended");
  const impersonation = impersonationContext(support);
  enterContext({ mode: "tenant-admin", tenantId: session.tenantId, writePolicy: impersonation?.readOnly ? IMPERSONATION_READ_ONLY : undefined, impersonation });
  const user = await tenantUserById(session.userId);
  if (!user || user.status !== "ACTIVE" || user.tenantId !== session.tenantId) {
    redirect("/admin/auth/login");
  }

  // ARCH-010: cached 15 s per process (lib/tenant/gate-cache.ts).
  const tenant = await loadTenantGate(user.tenantId);
  if (!tenant) redirect("/admin/auth/login");
  // TEN-001: suspended, archived or under maintenance.
  if (gateDecision(tenant, "admin")) redirect("/maintenance");

  if (module && !tenant.activeModules.includes(module)) {
    // The module this page belongs to isn't enabled for this tenant/user.
    // Bounce to whichever other module area is available, or back to login
    // (which surfaces a "no access" message) if neither is.
    if (module === "FLEET") {
      redirect(tenant.activeModules.includes("STATION") ? "/admin/station" : "/admin/auth/login?error=no_access");
    } else {
      redirect(tenant.activeModules.includes("FLEET") ? "/admin/fleet" : "/admin/auth/login?error=no_access");
    }
  }
  // TEN-001: switched on but not in the plan → Billing, which explains and offers the upgrade.
  if (module && !moduleInPlan(await planEntitlements(user.tenantId), module)) {
    redirect(`/admin/workspace/billing?upsell=${module}`);
  }

  const actor: TenantActor = {
    kind: "tenant",
    userId: user.id,
    tenantId: user.tenantId,
    isOwner: user.isOwner,
    organizationId: user.organizationId,
    activeModules: user.activeModules as Array<"STATION" | "FLEET">,
    permissions: new Set(canonicalPermissions([...user.stationPermissions, ...user.fleetPermissions])),
  };
  const scopedPermissions =
    module === "FLEET"
      ? user.fleetPermissions
      : module === "STATION"
        ? user.stationPermissions
        : [...user.stationPermissions, ...user.fleetPermissions];
  if (
    permission &&
    !hasPermission({ ...actor, permissions: new Set(canonicalPermissions(scopedPermissions)) }, permission)
  ) {
    // Fleet-only pages know their area; other pages default to the Fleet
    // home (the primary /admin surface) since we can't cheaply resolve
    // which module the caller belongs to at this layer.
    redirect(module === "STATION" ? "/admin/station/unauthorized" : "/admin/fleet/unauthorized");
  }
  return actor;
}

export async function requireClientPage(): Promise<ClientActor> {
  const session = await getSession(await readSessionToken("CLIENT"));
  if (!session || session.userType !== "CLIENT" || !session.tenantId) {
    redirect("/auth/login");
  }
  if (session.scope === "MUST_CHANGE_PASSWORD") {
    redirect("/auth/change-password");
  }
  enterContext({ mode: "tenant-client", tenantId: session.tenantId });
  // COM-003: the account's own login or one of its team members.
  const login = await resolveClientLogin(session.userId, session.tenantId);
  if (!login) redirect("/auth/login");
  return login.actor;
}

const DASHBOARD_BY_AREA = {
  platform: { type: "PLATFORM", dest: "/dashboard" },
  admin: { type: "TENANT", dest: "/admin" },
  client: { type: "CLIENT", dest: "/dashboard" },
} as const;

/**
 * Inverse guard for auth UIs (login / register / forgot / reset). If a valid
 * FULL-scope session exists, bounce to that area's dashboard. A
 * MUST_CHANGE_PASSWORD session is left alone so the user can still reach the
 * change-password page (which lives outside the guarded route group).
 */
export async function redirectIfAuthenticated(
  area: "platform" | "admin" | "client"
): Promise<void> {
  const { type, dest } = DASHBOARD_BY_AREA[area];
  const session = await getSession(await readSessionToken(type));
  if (!session) return;
  if (session.scope === "MUST_CHANGE_PASSWORD" || session.scope === "MFA_PENDING") return;
  redirect(dest);
}
