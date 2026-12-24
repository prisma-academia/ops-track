import { canonicalPermissions } from "@/lib/auth/permission-merge";
import { headers } from "next/headers";
import { loadTenantGate } from "@/lib/tenant/gate-cache";
import { prisma } from "@/lib/db/client";
import { runWithContext, enterContext, IMPERSONATION_READ_ONLY } from "@/lib/db/tenant-context";
import { checkImpersonation, impersonationContext, recordSupportWrite } from "@/lib/auth/impersonation-session";
import { mfaGateExempt, tenantMfaEnrolmentState } from "@/lib/auth/tenant-mfa-policy";
import { startMfaGrace } from "@/lib/auth/tenant-mfa-settings";
import { legalGatedApiPath } from "@/lib/legal/acceptance-shared";
import { assertLegalAcceptedForApi } from "@/lib/legal/acceptance";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { resolveHost } from "@/lib/auth/context";
import { tenantAccess, writePolicyFor } from "@/lib/billing/access";
import { assertTenantOpen } from "@/lib/tenant/gate";
import { assertModuleInPlan, planFeature } from "@/lib/tenant/entitlements";
import { DomainError } from "@/lib/api/domain-error";
import { clientIpFrom } from "@/lib/net/client-ip";
import { consoleGate } from "@/lib/auth/console-access";
import { globalMaintenance } from "@/lib/ops/flags";
import { resolveClientLogin } from "@/lib/auth/client-actor";
import {
  PERMISSIONS,
  clientCan,
  type ClientCapability,
  hasPermission,
  type PermissionKey,
  type PlatformActor,
  type TenantActor,
  type ClientActor,
} from "@/lib/auth/permissions";

export class AuthError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * `allowMfaEnrolment`: only for the two-step setup routes, so staff the MFA
 * policy applies to can still set it up (CON-001).
 */
export async function requirePlatformActor(permission?: PermissionKey, opts: { allowMfaEnrolment?: boolean } = {}): Promise<PlatformActor> {
  const h = await headers();
  // DOM-002: the platform console and its API only answer on PLATFORM_HOST.
  if (resolveHost(h.get("host")).mode !== "platform") {
    throw new AuthError(404, "Not found.");
  }
  const token = await readSessionToken("PLATFORM");
  const session = await getSession(token);
  if (!session || session.userType !== "PLATFORM") {
    throw new AuthError(401, "Authentication required.");
  }
  if (session.scope !== "FULL") {
    throw new AuthError(401, "Must complete password change.");
  }
  // Bind platform context for the remainder of this request handler.
  enterContext({ mode: "platform", tenantId: null });
  const user = await prisma.platformUser.findUnique({
    where: { id: session.userId },
  });
  if (!user || user.status !== "ACTIVE") throw new AuthError(401, "User not found or inactive.");
  // CON-001: IP allowlist and the two-step sign-in policy.
  const gate = await consoleGate(user, clientIpFrom(h), opts);
  if (!gate.ok && gate.reason === "ip_blocked") throw new DomainError(403, "ip_not_allowed", "The console can't be reached from this network.");
  if (!gate.ok) throw new DomainError(403, "mfa_enrolment_required", "Set up two-step sign-in in My security to continue.");

  const actor: PlatformActor = {
    kind: "platform",
    userId: user.id,
    isSuperAdmin: user.isSuperAdmin,
    permissions: new Set(user.permissions),
  };
  if (permission && !hasPermission(actor, permission)) {
    throw new AuthError(403, "Forbidden.");
  }
  return actor;
}

export async function requireTenantActor(
  permission?: PermissionKey,
  module?: "FLEET" | "STATION",
  /**
   * ID-008: the caller is a mutation whatever the method header says (server
   * actions, and routes outside the proxy such as the direct upload, where
   * `x-opstrack-method` is missing or could come from the caller).
   */
  opts?: { mutation?: boolean; /** Q5: only the two-step setup routes (staff the workspace policy applies to can still enrol). */ allowMfaEnrolment?: boolean }
): Promise<TenantActor> {
  const token = await readSessionToken("TENANT");
  const session = await getSession(token);
  if (!session || session.userType !== "TENANT" || !session.tenantId) {
    throw new AuthError(401, "Authentication required.");
  }
  if (session.scope !== "FULL") {
    throw new AuthError(401, "Must complete password change.");
  }
  // ID-008: a support ("view as") session lives only as long as its log; view-only writes nothing.
  const support = await checkImpersonation(session);
  if (support && "ended" in support) throw new AuthError(401, "The support session has ended.");
  const impersonation = impersonationContext(support);
  const supportPolicy = impersonation?.readOnly ? IMPERSONATION_READ_ONLY : undefined;
  // ID-008: view only means no mutation at all, not just no tenant-table writes (sessions, devices, uploads).
  const h = await headers();
  const method = h.get("x-opstrack-method");
  const isMutation = !!opts?.mutation || !!(method && !["GET", "HEAD", "OPTIONS"].includes(method.toUpperCase()));
  if (supportPolicy && isMutation) {
    throw new DomainError(403, "impersonation_read_only", supportPolicy.message ?? "This is a view-only support session.");
  }
  // Bind tenant context for the remainder of this request handler.
  enterContext({ mode: "tenant-admin", tenantId: session.tenantId, writePolicy: supportPolicy, impersonation });
  const user = await prisma.tenantUser.findUnique({
    where: { id: session.userId },
  });
  if (!user || user.status !== "ACTIVE" || user.tenantId !== session.tenantId) {
    throw new AuthError(401, "User not found or inactive.");
  }
  // ARCH-010: cached 15 s per process (lib/tenant/gate-cache.ts).
  const tenant = await loadTenantGate(user.tenantId);
  if (!tenant) throw new AuthError(401, "Authentication required.");
  // TEN-001: suspended / archived / maintenance apply to APIs too, not only pages.
  assertTenantOpen(tenant, "admin", { maintenanceMessage: await globalMaintenance() });
  // Q5: staff the workspace two-step policy applies to read only until they enrol (browser sessions; app and kiosk later).
  // The app sends its session as a Bearer token (a browser page can't read the httpOnly cookie to do the same).
  const appRequest = h.get("x-mobile-app") === "1" && /^bearer\s/i.test(h.get("authorization") ?? "") ? "1" : null;
  // Q5 follow-up: within the grace period (default 14 days) changes still go through; the banner shows the deadline.
  if (isMutation && !opts?.allowMfaEnrolment && !mfaGateExempt(session, appRequest)) {
    const enrolment = tenantMfaEnrolmentState(tenant.staffMfaPolicy, tenant.staffMfaGraceDays, user);
    if (enrolment.pending && enrolment.needsStart) await startMfaGrace(session.tenantId, user.id);
    if (enrolment.pending && enrolment.blocking) {
      throw new DomainError(403, "mfa_enrolment_required", "Set up two-step sign-in in My profile to continue: this workspace requires it for your role and the time to set it up has run out.");
    }
  }
  // Q32: in a support edit session every change is logged under the staff member with the session id, before it runs.
  if (impersonation && !impersonation.readOnly && isMutation) {
    await recordSupportWrite({ impersonation, tenantId: session.tenantId, viewAsUserId: user.id, method: method ?? "ACTION", path: h.get("x-opstrack-path"), requestId: h.get("x-request-id"), ip: clientIpFrom(h), userAgent: h.get("user-agent") });
  }

  if (module && tenant && !tenant.activeModules.includes(module)) {
    throw new AuthError(403, `Module ${module} is not enabled for this tenant.`);
  }
  // TEN-001: the module must also be in the plan (self-serve billing only; cached 30 s).
  if (module) await assertModuleInPlan(session.tenantId, module);
  // BIL-012: rebind with the billing write policy (read-only states).
  const writePolicy = supportPolicy ?? writePolicyFor(await tenantAccess(session.tenantId), !!tenant.readOnlyAt);
  if (writePolicy) enterContext({ mode: "tenant-admin", tenantId: session.tenantId, writePolicy, impersonation });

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
  if (permission) {
    // D-70: one catalogue; old mobile keys are translated, not looked up as alternatives.
    const scopedActor = { ...actor, permissions: new Set(canonicalPermissions(scopedPermissions)) };
    if (!hasPermission(scopedActor, permission)) {
      throw new AuthError(403, "Forbidden.");
    }
  }
  // Q28 follow-up: billing and settings changes wait for an overdue owner's legal acceptance (the path is set by the proxy only).
  if (isMutation && user.isOwner && legalGatedApiPath(h.get("x-opstrack-path"))) await assertLegalAcceptedForApi(actor);
  return actor;
}

/**
 * COM-003: `can` limits the route to the client roles allowed that
 * capability (lib/auth/permissions.ts CLIENT_CAPABILITIES); reads pass none.
 */
export async function requireClientActor(can?: ClientCapability): Promise<ClientActor> {
  const token = await readSessionToken("CLIENT");
  const session = await getSession(token);
  if (!session || session.userType !== "CLIENT" || !session.tenantId) {
    throw new AuthError(401, "Authentication required.");
  }
  if (session.scope !== "FULL") {
    throw new AuthError(401, "Must complete password change.");
  }
  // Bind tenant-client context for the remainder of this request handler.
  enterContext({ mode: "tenant-client", tenantId: session.tenantId });
  // COM-003: the account's own login or one of its team members.
  const login = await resolveClientLogin(session.userId, session.tenantId);
  // TEN-001: the tenant's status, maintenance and the portal switch.
  const tenant = await prisma.tenant.findUnique({ where: { id: session.tenantId }, select: { status: true, settingsJson: true, readOnlyAt: true } });
  if (!tenant) throw new AuthError(401, "Authentication required.");
  assertTenantOpen(tenant, "client", { maintenanceMessage: await globalMaintenance() });
  // TEN-001: a plan can leave the customer portal out (feature clientPortal: false).
  if (!(await planFeature(session.tenantId, "clientPortal"))) {
    throw new DomainError(403, "portal_disabled", "The customer portal isn't available for this workspace.");
  }
  if (!login) {
    throw new AuthError(401, "Client not found or inactive.");
  }
  if (can && !clientCan(login.actor, can)) {
    throw new DomainError(403, "client_role_forbidden", "Your role on this account can't do this. Ask your account admin.");
  }
  const writePolicy = writePolicyFor(await tenantAccess(session.tenantId), !!tenant.readOnlyAt);
  if (writePolicy) enterContext({ mode: "tenant-client", tenantId: session.tenantId, writePolicy });
  return login.actor;
}

/**
 * Run `fn` bound to the actor's tenant so the Prisma tenant-scope guard
 * (lib/db/extension.ts) injects the correct tenantId. Use for tenant/client
 * API route bodies after the guard succeeds.
 */
export function withTenantContext<T>(
  actor: TenantActor | ClientActor,
  fn: () => Promise<T> | T
): Promise<T> | T {
  return runWithContext(
    {
      mode: actor.kind === "client" ? "tenant-client" : "tenant-admin",
      tenantId: actor.tenantId,
    },
    fn
  );
}

/** Run `fn` in platform context (no bound tenant). */
export function withPlatformContext<T>(fn: () => Promise<T> | T): Promise<T> | T {
  return runWithContext({ mode: "platform", tenantId: null }, fn);
}

export function assertTenantOwner(
  actor: TenantActor,
  message = "Only the workspace owner can perform this action."
) {
  if (!actor.isOwner) {
    throw new AuthError(403, message);
  }
}

export async function resolvedHostMode(): Promise<{ mode: string; tenantId: string | null }> {
  const h = await headers();
  return {
    mode: h.get("x-app-mode") ?? "platform",
    tenantId: h.get("x-tenant-id"),
  };
}

export { PERMISSIONS };
