import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { resolveLogoUrl } from "@/lib/email/branding";
import { parseTenantSettings } from "@/lib/tenant/settings";

export type PartnerLogo = {
  name: string;
  image: string;
  lightimg?: string;
};

export const FALLBACK_PARTNER_LOGOS: PartnerLogo[] = [
  {
    name: "ASA Oil Nig Limited",
    image: "/assets/icons/asa-oil-image.jpeg",
    lightimg: "/assets/icons/asa-oil-logo.png",
  },
];

/**
 * Cross-tenant by design (marketing page), so it binds the platform context
 * explicitly and is cached for an hour (PLAT-004).
 * TODO(owner decision): partner logos should be opt-in per tenant.
 */
export const getLandingPartnerLogos = unstable_cache(
  async (): Promise<PartnerLogo[]> =>
    runWithContext({ mode: "platform", tenantId: null }, loadLandingPartnerLogos),
  ["landing-partner-logos-v1"],
  { revalidate: 3600, tags: ["landing-partner-logos"] },
);

async function loadLandingPartnerLogos(): Promise<PartnerLogo[]> {
  const [tenants, stationOrgs] = await Promise.all([
    prisma.tenant.findMany({
      where: { status: "ACTIVE" },
      select: { id: true, name: true, settingsJson: true },
      take: 40,
    }),
    prisma.organization.findMany({
      where: {
        isActive: true,
        logoKey: { not: null },
        stations: { some: {} },
      },
      select: { id: true, name: true, logoKey: true },
      take: 40,
    }),
  ]);

  const logos: PartnerLogo[] = [];
  const seen = new Set<string>();

  for (const tenant of tenants) {
    const image = resolveLogoUrl(parseTenantSettings(tenant.settingsJson).logoKey);
    if (!image || seen.has(image)) continue;
    seen.add(image);
    logos.push({ name: tenant.name, image });
  }

  for (const org of stationOrgs) {
    const image = resolveLogoUrl(org.logoKey);
    if (!image || seen.has(image)) continue;
    seen.add(image);
    logos.push({ name: org.name, image });
  }

  return logos.length > 0 ? logos : FALLBACK_PARTNER_LOGOS;
}
