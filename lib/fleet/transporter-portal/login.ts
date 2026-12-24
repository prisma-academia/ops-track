import { headers } from "next/headers";
import { prisma } from "@/lib/db/client";
import { enterContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { resolveHost } from "@/lib/auth/context";
import { burnPasswordCheck, verifyPassword } from "@/lib/auth/password";
import { createSession } from "@/lib/auth/session";
import { computeLockoutUntil, isLocked, recordLoginAttempt, shouldLockAccount } from "@/lib/auth/rate-limit";
import { audit } from "@/lib/auth/audit";
import { assertTenantOpen } from "@/lib/tenant/gate";
import { globalMaintenance } from "@/lib/ops/flags";

type Meta = { ip: string | null; userAgent: string | null };

/** FLT-012: the workspace behind this host, open and running the fleet module; binds its context. */
export async function bindPortalTenant(): Promise<{ id: string; slug: string; name: string }> {
  const ctx = resolveHost((await headers()).get("host"));
  if (ctx.mode !== "tenant") throw new DomainError(400, "no_tenant", "Open the transporter portal on the workspace address.");
  const tenant = await prisma.tenant.findUnique({ where: { slug: ctx.slug }, select: { id: true, slug: true, name: true, status: true, settingsJson: true, activeModules: true } });
  if (!tenant) throw new DomainError(404, "not_found", "Unknown workspace.");
  assertTenantOpen(tenant, "admin", { maintenanceMessage: await globalMaintenance() });
  if (!tenant.activeModules.includes("FLEET")) throw new DomainError(403, "module_disabled", "The transporter portal isn't available for this workspace.");
  enterContext({ mode: "tenant-client", tenantId: tenant.id });
  return { id: tenant.id, slug: tenant.slug, name: tenant.name };
}

/**
 * FLT-012: a transporter portal login signs in with its own e-mail and
 * password (TRANSPORTER session, its own cookie). Same lockout rules as the
 * other sign-ins; failures are counted per workspace and e-mail.
 */
export async function loginTransporterMember(email: string, password: string, meta: Meta) {
  const tenant = await bindPortalTenant();
  const normalized = email.trim().toLowerCase();
  const identifier = `partner:${tenant.slug}:${normalized}`;
  const member = await prisma.transporterMember.findUnique({
    where: { tenantId_email: { tenantId: tenant.id, email: normalized } },
    omit: { passwordHash: false },
    include: { transporter: { select: { id: true, name: true, status: true, isActive: true } } },
  });
  const usable = member && member.status === "ACTIVE" && member.passwordHash && member.transporter.isActive && member.transporter.status === "ACTIVE";
  if (!member || !usable || !member.passwordHash) {
    await burnPasswordCheck(password);
    await recordLoginAttempt(identifier, "tenant-client", false, meta.ip);
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  if (isLocked(member.lockedUntil)) throw new DomainError(429, "locked", "Account is temporarily locked.");
  const okPw = await verifyPassword(member.passwordHash, password);
  await recordLoginAttempt(identifier, "tenant-client", okPw, meta.ip);
  if (!okPw) {
    const lock = await shouldLockAccount(identifier, "tenant-client");
    await prisma.transporterMember.update({
      where: { id: member.id },
      data: { failedLoginAttempts: { increment: 1 }, lockedUntil: lock ? computeLockoutUntil() : member.lockedUntil },
    });
    throw new DomainError(401, "invalid_credentials", "Invalid credentials.");
  }
  await prisma.transporterMember.update({ where: { id: member.id }, data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await createSession({ userId: member.id, userType: "TRANSPORTER", tenantId: tenant.id, scope: "FULL", ip: meta.ip, userAgent: meta.userAgent });
  await audit({
    module: "FLEET",
    actorType: "TRANSPORTER",
    actorId: member.id,
    action: "auth.transporter_login",
    tenantId: tenant.id,
    targetType: "TransporterMember",
    targetId: member.id,
    after: { transporterId: member.transporter.id, role: member.role },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return { redirect: "/partner", user: { id: member.id, name: member.fullName, email: member.email, role: member.role, transporter: member.transporter.name } };
}
