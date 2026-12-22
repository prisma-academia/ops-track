import { prisma } from "@/lib/db/client";
import { urls } from "@/lib/hosts";

/** Where Paystack sends a client back after paying: always their tenant's portal. */
export async function clientPortalCallbackUrl(tenantId: string): Promise<string> {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
  if (!tenant) throw new Error("tenant_not_found");
  return urls.tenant(tenant.slug, "/c/dashboard?payment=verify");
}
