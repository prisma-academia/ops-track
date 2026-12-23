import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { isValidSlug, RESERVED_SLUGS } from "@/lib/auth/context";

/**
 * SEC-016: workspace addresses staff have blocked (the ReservedSlug table):
 * brand names, a customer's name held for a deal in progress, look-alikes of
 * an existing workspace. Refused by sign-up and by the console alike
 * (lib/tenant/slug-availability.ts). The built-in infrastructure names
 * (RESERVED_SUBDOMAINS) are always reserved and are not listed here.
 */
export const ReservedSlugInput = z.object({
  slug: z.string().trim().toLowerCase().min(3).max(32).regex(/^[a-z0-9-]+$/, "Lowercase letters, digits and hyphens only."),
  reason: z.string().trim().min(3, "Say why it is blocked.").max(200),
});

export type ReservedSlugRow = { slug: string; reason: string; createdAt: Date };

export async function listReservedSlugs(): Promise<ReservedSlugRow[]> {
  return prisma.reservedSlug.findMany({ orderBy: { slug: "asc" }, take: 1000 });
}

export async function addReservedSlug(input: z.infer<typeof ReservedSlugInput>): Promise<ReservedSlugRow> {
  const { slug, reason } = input;
  if (!isValidSlug(slug)) throw new DomainError(400, "invalid_slug", "Use 3 to 32 lowercase letters, digits or hyphens, not starting or ending with a hyphen.");
  if (RESERVED_SLUGS.has(slug)) throw new DomainError(409, "slug_already_reserved", "This address is always reserved.");
  const [existing, tenant] = await Promise.all([
    prisma.reservedSlug.findUnique({ where: { slug } }),
    prisma.tenant.findUnique({ where: { slug }, select: { status: true } }),
  ]);
  if (existing) throw new DomainError(409, "slug_already_reserved", "This address is already blocked.");
  if (tenant && tenant.status !== "ARCHIVED") throw new DomainError(409, "slug_taken", "A workspace uses this address.");
  return prisma.reservedSlug.create({ data: { slug, reason } });
}

export async function removeReservedSlug(slug: string): Promise<ReservedSlugRow> {
  const row = await prisma.reservedSlug.findUnique({ where: { slug } });
  if (!row) throw new DomainError(404, "not_found", "This address is not blocked.");
  await prisma.reservedSlug.delete({ where: { slug } });
  return row;
}
