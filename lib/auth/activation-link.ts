import { prisma } from "@/lib/db/client";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/auth/tokens";
import { sendEmail } from "@/lib/email/send";
import { activationEmail } from "@/lib/email/templates";
import type { EmailBrand } from "@/lib/email/branding";
import { urls } from "@/lib/hosts";

/** How long a new owner's activation link stays valid. */
export const ACTIVATION_TTL_HOURS = 72;

/**
 * PLAT-002 (US-1.1): one-time activation link for a workspace owner created
 * by platform staff. Reuses the password-reset token table and page: the
 * link opens `/admin/auth/reset-password` on the tenant host, which consumes
 * the token once and sets the owner's own password. No password is ever
 * chosen by staff or sent by e-mail. Any earlier unused link is revoked.
 */
export async function sendOwnerActivationLink(input: {
  tenantId: string;
  tenantSlug: string;
  workspaceName: string;
  userId: string;
  email: string;
  name: string | null;
  brand?: EmailBrand;
}): Promise<{ expiresAt: Date }> {
  const raw = newOpaqueToken();
  const expiresAt = new Date(Date.now() + ACTIVATION_TTL_HOURS * 60 * 60 * 1000);
  await prisma.passwordResetToken.deleteMany({ where: { userType: "TENANT", userId: input.userId, consumedAt: null } });
  await prisma.passwordResetToken.create({
    data: { tokenHash: hashOpaqueToken(raw), userType: "TENANT", userId: input.userId, tenantId: input.tenantId, expiresAt },
  });
  const activateUrl = urls.tenant(input.tenantSlug, `/admin/auth/reset-password?token=${encodeURIComponent(raw)}`);
  await sendEmail({
    to: input.email,
    subject: `Activate your ${input.workspaceName} workspace`,
    html: activationEmail({ name: input.name, workspaceName: input.workspaceName, activateUrl, expiresInHours: ACTIVATION_TTL_HOURS, brand: input.brand }),
  });
  return { expiresAt };
}
