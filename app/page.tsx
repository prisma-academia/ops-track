import type { Metadata } from "next";
import LandingPage from "@/components/landing-page";
import { getLandingStats } from "@/lib/landing/stats";
import { FALLBACK_PARTNER_LOGOS, getLandingPartnerLogos } from "@/lib/landing/partner-logos";
import { COMPANY_LOGO, COMPANY_NAME } from "@/lib/branding";
import { hostConfigFromEnv, originFor } from "@/lib/hosts";

const DESCRIPTION =
  "Fuel station and fleet operations in one place: station days, tank stock, prices, trips, trucks and drivers, with approvals and an audit trail.";

/** PLAT-004: search and link-preview text for the public landing page. */
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(originFor.marketing(hostConfigFromEnv())),
    alternates: { canonical: "/" },
    description: DESCRIPTION,
    openGraph: {
      type: "website",
      siteName: COMPANY_NAME,
      title: `${COMPANY_NAME}: fleet and fuel station operations`,
      description: DESCRIPTION,
      images: [{ url: COMPANY_LOGO.bannerImage }],
    },
    twitter: { card: "summary_large_image", title: COMPANY_NAME, description: DESCRIPTION },
  };
}

export default async function Root() {
  // The marketing page must render even when the database is unreachable;
  // failures are not cached (the cached functions throw, we fall back here).
  const [stats, partnerLogos] = await Promise.all([
    getLandingStats().catch(() => ({ trucks: 0, stations: 0, transports: 0, tanks: 0 })),
    getLandingPartnerLogos().catch(() => FALLBACK_PARTNER_LOGOS),
  ]);

  return <LandingPage stats={stats} partnerLogos={partnerLogos} />;
}
