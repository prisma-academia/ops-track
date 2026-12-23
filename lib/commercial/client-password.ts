import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { TenantActor } from "@/lib/auth/permissions";
import { hashPassword, generateTempPassword, recordPassword } from "@/lib/auth/password";
import { revokeAllSessionsForUser } from "@/lib/auth/session";
import { sendEmail } from "@/lib/email/send";
import { tempPasswordEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { audit } from "@/lib/auth/audit";
import { displayName } from "@/lib/auth/display";
import { urls } from "@/lib/hosts";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

/**
 * Staff reset a client login's password: a temporary one is e-mailed, every
 * session is signed out and the client must change it at the next sign-in.
 */
export async function resetClientPassword(actor: TenantActor, clientId: string, meta: { ip: string | null; userAgent: string | null }) {
  const repo = clientsRepo(tenantScope());
  const target = await repo.requireClient(clientId);
  const tenant = await prisma.tenant.findUnique({ where: { id: actor.tenantId } });
  if (!tenant) throw new DomainError(404, "not_found", "Tenant not found.");

  const tempPassword = generateTempPassword();
  const passwordHash = await hashPassword(tempPassword);
  await repo.setPassword(clientId, passwordHash);
  await recordPassword("CLIENT", clientId, passwordHash);
  await revokeAllSessionsForUser("CLIENT", clientId);
  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "client.reset_password",
    tenantId: actor.tenantId,
    targetType: "Client",
    targetId: clientId,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });

  const loginUrl = urls.tenant(tenant.slug, "/auth/login");
  await sendEmail({
    to: target.email,
    subject: "Your password has been reset",
    html: tempPasswordEmail({
      name: displayName({ firstName: target.firstName, lastName: target.lastName, email: target.email }),
      loginUrl,
      tempPassword,
      brand: emailBrandFromTenant(tenant),
    }),
  });
}
