import LandingPage from "@/components/landing-page";
import { getLandingStats } from "@/lib/landing/stats";
import { FALLBACK_PARTNER_LOGOS, getLandingPartnerLogos } from "@/lib/landing/partner-logos";

export default async function Root() {
  // The marketing page must render even when the database is unreachable;
  // failures are not cached (the cached functions throw, we fall back here).
  const [stats, partnerLogos] = await Promise.all([
    getLandingStats().catch(() => ({ trucks: 0, stations: 0, transports: 0, tanks: 0 })),
    getLandingPartnerLogos().catch(() => FALLBACK_PARTNER_LOGOS),
  ]);

  return <LandingPage stats={stats} partnerLogos={partnerLogos} />;
}
