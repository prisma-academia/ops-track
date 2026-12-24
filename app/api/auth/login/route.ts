import { permissionsForClients } from "@/lib/auth/permission-merge";
import { LoginBody } from "@opstrack/contracts/auth";
import { assertTenantOpen } from "@/lib/tenant/gate";
import { globalMaintenance } from "@/lib/ops/flags";
import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import {
  recordLoginAttempt,
  shouldLockAccount,
  computeLockoutUntil,
  isLocked,
  enforceRateLimit,
  RATE_PRESETS,
} from "@/lib/auth/rate-limit";
import { audit, requestMeta } from "@/lib/auth/audit";
import { resolveTenantFromHeaders } from "@/lib/auth/context";
import { enterContext } from "@/lib/db/tenant-context";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { consoleIpAllowed, getConsoleSecurity } from "@/lib/platform/console-settings";

import { clientProfileIncomplete } from "@/lib/auth/client-profile";
import { TENANT_HOME } from "@/lib/workspace/routes";
import { enrolDevice, issueRefreshToken, type DeviceInfo } from "@/lib/auth/devices";

/**
 * ARCH-011: the body is the shared mobile contract (SEC-013 canonical e-mail;
 * ID-003 optional `device`, with which the response carries a refresh token).
 */
const Body = LoginBody;

/** ID-003: enrol the device before the session is made, so the session belongs to it. */
async function deviceFor(device: DeviceInfo | undefined, who: { userId: string; userType: "TENANT" | "CLIENT"; tenantId: string }, ip: string | null) {
  return device ? enrolDevice({ ...who, device, ip }) : null;
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const json = await request.json();
    const { email, password, surface, device } = Body.parse(json);
    const meta = requestMeta(request);
    await enforceRateLimit(RATE_PRESETS.LOGIN, [meta.ip, email.toLowerCase()]);

    const h = await headers();
    const host = h.get("host");
    const xTenantSlug = h.get("x-tenant-slug");
    const ctx = resolveTenantFromHeaders(host, xTenantSlug);

    if (ctx.mode === "platform") {
      enterContext({ mode: "platform", tenantId: null });
      const result = await loginPlatform(email, password, meta);
      return ok(result);
    }
    if (ctx.mode === "tenant") {
      const resolvedSurface = surface ?? "tenant_admin";
      if (resolvedSurface === "tenant_admin") {
        const result = await loginTenant(ctx.slug, email, password, meta, device);
        return ok(result);
      }
      const result = await loginClient(ctx.slug, email, password, meta, device);
      return ok(result);
    }
    throw new DomainError(404, "not_found", "Unknown context.");
  } catch (e) {
    return handleError(e, request);
  }
}

async function loginPlatform(email: string, password: string, meta: { ip: string | null; userAgent: string | null }) {
  // CON-001: outside the console IP allowlist, don't even check the password.
  if (!consoleIpAllowed(await getConsoleSecurity(), meta.ip)) {
    throw new DomainError(403, "ip_not_allowed", "The console can't be reached from this network.");
  }
  const user = await prisma.platformUser.findUnique({
    where: { email: email.toLowerCase() },
    omit: { passwordHash: false },
  });
  if (!user || user.status !== "ACTIVE") {
    await burnPasswordCheck(password);
    await recordLoginAttempt(email, "platform", false, meta.ip);
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  if (isLocked(user.lockedUntil)) {
    throw new DomainError(429, "locked", "Account is temporarily locked.");
  }
  const okPw = await verifyPassword(user.passwordHash, password);
  await recordLoginAttempt(email, "platform", okPw, meta.ip);

  if (!okPw) {
    const lock = await shouldLockAccount(email, "platform");
    await prisma.platformUser.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: { increment: 1 },
        lockedUntil: lock ? computeLockoutUntil() : user.lockedUntil,
      },
    });
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }

  await prisma.platformUser.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
  });

  // ID-005: with an authenticator on, the password alone only reaches the code screen.
  const mfaRequired = !!user.mfaEnabledAt;
  const scope = mfaRequired ? "MFA_PENDING" : user.mustChangePassword ? "MUST_CHANGE_PASSWORD" : "FULL";
  await createSession({
    userId: user.id,
    userType: "PLATFORM",
    tenantId: null,
    scope,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  await audit({
    actorType: "PLATFORM_USER",
    actorId: user.id,
    action: "auth.login",
    tenantId: null,
    targetType: "PlatformUser",
    targetId: user.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  if (mfaRequired) return { mfaRequired: true, mustChangePassword: user.mustChangePassword, redirect: "/auth/mfa" };
  return { mustChangePassword: user.mustChangePassword, redirect: user.mustChangePassword ? "/auth/change-password" : "/dashboard" };
}

async function loginTenant(slug: string, email: string, password: string, meta: { ip: string | null; userAgent: string | null }, device?: DeviceInfo) {
  const tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (!tenant) throw new DomainError(404, "not_found", "Unknown tenant.");
  if (tenant.status !== "ACTIVE") throw new DomainError(403, "tenant_blocked", "Tenant is not active.");
  assertTenantOpen(tenant, "admin", { maintenanceMessage: await globalMaintenance() }); // TEN-001 / CON-011: maintenance
  enterContext({ mode: "tenant-admin", tenantId: tenant.id });

  const user = await prisma.tenantUser.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email: email.toLowerCase() } },
    omit: { passwordHash: false },
    include: { stations: true },
  });
  if (!user || user.status !== "ACTIVE") {
    await burnPasswordCheck(password);
    await recordLoginAttempt(`${slug}:${email}`, "tenant-admin", false, meta.ip);
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  if (isLocked(user.lockedUntil)) {
    throw new DomainError(429, "locked", "Account is temporarily locked.");
  }
  const okPw = await verifyPassword(user.passwordHash, password);
  await recordLoginAttempt(`${slug}:${email}`, "tenant-admin", okPw, meta.ip);

  if (!okPw) {
    const lock = await shouldLockAccount(`${slug}:${email}`, "tenant-admin");
    await prisma.tenantUser.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: { increment: 1 },
        lockedUntil: lock ? computeLockoutUntil() : user.lockedUntil,
      },
    });
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }

  await prisma.tenantUser.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
  });

  // ID-005: with an authenticator on, the password alone only reaches the code screen.
  // The app gets the pending session's token and no refresh token until the code is entered.
  const mfaRequired = !!user.mfaEnabledAt;
  const scope = mfaRequired ? "MFA_PENDING" : user.mustChangePassword ? "MUST_CHANGE_PASSWORD" : "FULL";
  const enrolled = await deviceFor(device, { userId: user.id, userType: "TENANT", tenantId: tenant.id }, meta.ip);
  const { token } = await createSession({
    userId: user.id,
    userType: "TENANT",
    tenantId: tenant.id,
    scope,
    ip: meta.ip,
    userAgent: meta.userAgent,
    deviceId: enrolled?.id ?? null,
  });
  const refresh = enrolled && !mfaRequired ? { deviceId: enrolled.id, ...(await issueRefreshToken(enrolled.id)) } : {};
  await audit({
    actorType: "TENANT_USER",
    actorId: user.id,
    action: "auth.login",
    tenantId: tenant.id,
    targetType: "TenantUser",
    targetId: user.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  // UX-004: everyone lands on their role home ("Today"), which works for
  // station, fleet and mixed tenants alike.
  let defaultRedirect = "/admin";
  const availableModules = user.activeModules.filter((m) => tenant.activeModules.includes(m));
  if (availableModules.includes("FLEET") || availableModules.includes("STATION")) {
    defaultRedirect = TENANT_HOME;
  }
  if (mfaRequired) {
    return { mfaRequired: true, mustChangePassword: user.mustChangePassword, redirect: "/admin/auth/mfa", token, ...(enrolled ? { deviceId: enrolled.id } : {}) };
  }

  return { 
    mustChangePassword: user.mustChangePassword, 
    redirect: user.mustChangePassword ? "/admin/auth/change-password" : defaultRedirect,
    token,
    ...refresh,
    user: {
      id: user.id,
      name: `${user.firstName} ${user.lastName}`,
      email: user.email,
      role: user.isOwner ? "Owner" : "Admin",
      permissions: permissionsForClients([...user.stationPermissions, ...user.fleetPermissions]),
      stations: user.isOwner 
        ? await prisma.station.findMany({ where: { tenantId: tenant.id } })
        : user.stations,
    }
  };
}

async function loginClient(
  slug: string,
  email: string,
  password: string,
  meta: { ip: string | null; userAgent: string | null },
  device?: DeviceInfo,
) {
  const tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (!tenant) throw new DomainError(404, "not_found", "Unknown tenant.");
  if (tenant.status !== "ACTIVE") throw new DomainError(403, "tenant_blocked", "Tenant is not active.");
  assertTenantOpen(tenant, "client", { maintenanceMessage: await globalMaintenance() }); // TEN-001 / CON-011: maintenance, portal switch
  enterContext({ mode: "tenant-client", tenantId: tenant.id });

  const normalized = email.toLowerCase();
  const identifier = `${slug}:${normalized}`;

  const user = await prisma.client.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email: normalized } },
    omit: { passwordHash: false },
  });
  // COM-003: not the account's own login, so maybe one of its team members.
  if (!user) return loginClientMember(tenant.id, identifier, normalized, password, meta, device);
  if (user.status !== "ACTIVE") {
    await burnPasswordCheck(password);
    await recordLoginAttempt(identifier, "tenant-client", false, meta.ip);
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  if (!user.passwordHash) {
    await recordLoginAttempt(identifier, "tenant-client", false, meta.ip);
    throw new DomainError(
      401,
      "no_password",
      "No password on file. Use “Forgot password”, complete registration from your email link, or ask an administrator to send a reset."
    );
  }
  if (isLocked(user.lockedUntil)) {
    throw new DomainError(429, "locked", "Account is temporarily locked.");
  }
  const okPw = await verifyPassword(user.passwordHash, password);
  await recordLoginAttempt(identifier, "tenant-client", okPw, meta.ip);

  if (!okPw) {
    const lock = await shouldLockAccount(identifier, "tenant-client");
    await prisma.client.update({
      where: { id: user.id },
      data: {
        failedLoginAttempts: { increment: 1 },
        lockedUntil: lock ? computeLockoutUntil() : user.lockedUntil,
      },
    });
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }

  await prisma.client.update({
    where: { id: user.id },
    data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
  });

  const scope = user.mustChangePassword ? "MUST_CHANGE_PASSWORD" : "FULL";
  const enrolled = await deviceFor(device, { userId: user.id, userType: "CLIENT", tenantId: tenant.id }, meta.ip);
  const { token } = await createSession({
    userId: user.id,
    userType: "CLIENT",
    tenantId: tenant.id,
    scope,
    ip: meta.ip,
    userAgent: meta.userAgent,
    deviceId: enrolled?.id ?? null,
  });
  const refresh = enrolled ? { deviceId: enrolled.id, ...(await issueRefreshToken(enrolled.id)) } : {};
  await audit({
    actorType: "CLIENT",
    actorId: user.id,
    action: "auth.client_login",
    tenantId: tenant.id,
    targetType: "Client",
    targetId: user.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  const profileIncomplete = clientProfileIncomplete(user.profileJson);
  const redirect = user.mustChangePassword
    ? "/auth/change-password"
    : profileIncomplete
      ? "/profile"
      : "/dashboard";
  return { 
    mustChangePassword: user.mustChangePassword, 
    redirect,
    token,
    ...refresh,
    user: {
      id: user.id,
      name: `${user.firstName} ${user.lastName}`,
      email: user.email,
      role: "Client"
    }
  };
}

/** COM-003 (US-11.6): a client team member signs in with their own e-mail and password. */
async function loginClientMember(
  tenantId: string,
  identifier: string,
  email: string,
  password: string,
  meta: { ip: string | null; userAgent: string | null },
  device?: DeviceInfo,
) {
  const member = await prisma.clientMember.findUnique({
    where: { tenantId_email: { tenantId, email } },
    omit: { passwordHash: false },
    include: { client: { select: { id: true, status: true, firstName: true, lastName: true, companyName: true, accountStage: true } } },
  });
  if (!member || member.status !== "ACTIVE" || !member.passwordHash || member.client.status !== "ACTIVE") {
    await burnPasswordCheck(password);
    await recordLoginAttempt(identifier, "tenant-client", false, meta.ip);
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  if (isLocked(member.lockedUntil)) {
    throw new DomainError(429, "locked", "Account is temporarily locked.");
  }
  const okPw = await verifyPassword(member.passwordHash, password);
  await recordLoginAttempt(identifier, "tenant-client", okPw, meta.ip);
  if (!okPw) {
    const lock = await shouldLockAccount(identifier, "tenant-client");
    await prisma.clientMember.update({
      where: { id: member.id },
      data: { failedLoginAttempts: { increment: 1 }, lockedUntil: lock ? computeLockoutUntil() : member.lockedUntil },
    });
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  await prisma.clientMember.update({ where: { id: member.id }, data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });

  // The session belongs to the member; the guards resolve it to the account (lib/auth/client-actor.ts).
  const enrolled = await deviceFor(device, { userId: member.id, userType: "CLIENT", tenantId }, meta.ip);
  const { token } = await createSession({
    userId: member.id,
    userType: "CLIENT",
    tenantId,
    scope: "FULL",
    ip: meta.ip,
    userAgent: meta.userAgent,
    deviceId: enrolled?.id ?? null,
  });
  const refresh = enrolled ? { deviceId: enrolled.id, ...(await issueRefreshToken(enrolled.id)) } : {};
  await audit({
    actorType: "CLIENT",
    actorId: member.id,
    action: "auth.client_member_login",
    tenantId,
    targetType: "ClientMember",
    targetId: member.id,
    after: { clientId: member.client.id, role: member.role },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return {
    mustChangePassword: false,
    redirect: "/dashboard",
    token,
    ...refresh,
    user: { id: member.id, name: member.fullName, email: member.email, role: member.role, clientId: member.client.id },
  };
}
