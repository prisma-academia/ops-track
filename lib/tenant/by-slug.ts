import { cache } from "react";
import { prisma } from "@/lib/db/client";

/**
 * H-7: one tenant lookup per request. Layouts, metadata, locale and page
 * context all ask for the current host's tenant; React `cache()` memoises the
 * query for the duration of a server render. (Tenant is a global model.)
 */
export const tenantBySlug = cache(async (slug: string) =>
  prisma.tenant.findUnique({
    where: { slug },
    select: {
      id: true,
      slug: true,
      name: true,
      status: true,
      settingsJson: true,
      companyEmail: true,
      companyPhone: true,
      addressLine1: true,
      addressLine2: true,
      city: true,
      region: true,
      country: true,
    },
  }),
);
