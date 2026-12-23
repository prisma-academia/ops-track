import type { Tx } from "@/lib/billing/activation";
import { validatePolicy } from "@/lib/auth/password";
import { DomainError } from "@/lib/api/domain-error";

/**
 * PLAT-002 (US-1.1): when staff create a workspace the owner should get a
 * one-time activation link. A staff-set password is still allowed (opt-out),
 * and is then required and checked against the password policy.
 */
export function assertOwnerPassword(body: { sendActivationLink: boolean; password?: string }): void {
  if (body.sendActivationLink) return;
  if (!body.password || body.password.length < 12) {
    throw new DomainError(400, "weak_password", "Set a password of at least 12 characters, or send the owner an activation link.");
  }
  const policy = validatePolicy(body.password);
  if (!policy.ok) throw new DomainError(400, "weak_password", policy.reason);
}

/**
 * PLAT-002 (US-1.1): what every new workspace starts with, on top of the
 * built-in roles and the billing subscription. Called inside the creation
 * transaction by both the staff (lead conversion) and the self-serve flows.
 *
 * - The INTERNAL organisation: the business itself. Stations, station bank
 *   accounts and the stations import all need an organisation; without one
 *   a new owner hit "Set up your organisation first" before doing anything.
 *
 * Operating policies need no row: `getTenantPolicy` falls back to
 * `DEFAULT_POLICY` until the owner saves their own (the "Review your
 * operating policies" checklist step stays open until they do).
 */
export async function createWorkspaceDefaults(
  tx: Tx,
  tenant: { id: string; name: string; slug: string; companyEmail?: string | null; companyPhone?: string | null },
): Promise<{ organizationId: string }> {
  const existing = await tx.organization.findFirst({ where: { tenantId: tenant.id, type: "INTERNAL" }, select: { id: true } });
  if (existing) return { organizationId: existing.id };
  const org = await tx.organization.create({
    data: {
      tenantId: tenant.id,
      name: tenant.name,
      slug: tenant.slug,
      type: "INTERNAL",
      companyEmail: tenant.companyEmail ?? null,
      companyPhone: tenant.companyPhone ?? null,
    },
    select: { id: true },
  });
  return { organizationId: org.id };
}
