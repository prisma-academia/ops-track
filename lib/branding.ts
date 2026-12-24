/** Platform and vendor brand assets. Safe to import from client components. */

export const COMPANY_NAME = "OpsTrack";

export const COMPANY_PHONE = "+234 701230000";
export const COMPANY_PHONE_TEL = "+234701230000";
export const COMPANY_EMAIL = "opstrack@prismforge.ng";

export const COMPANY_LOGO = {
  /** Circular mark — compact spots, sidebars, fallbacks */
  icon: "/assets/images/opstrack-icon.png",
  /** Wordmark lockup for dark backgrounds (white, transparent) */
  banner: "/assets/images/ops-track-banner-icon.png",
  /** Wordmark lockup with a filled background — use on light surfaces */
  bannerImage: "/assets/images/ops-track-banner-image.png",
  favicon: "/assets/images/favicon.png",
} as const;

export const STORE_ICONS = {
  appStore: "/assets/images/appstore.png",
  playStore: "/assets/images/playstore.png",
} as const;

/**
 * PLAT-004: mobile app store listings. Inlined at build time; while unset the
 * landing page shows the store badges as "Coming soon" (not a dead `#` link).
 */
export const STORE_LINKS = {
  appStore: process.env.NEXT_PUBLIC_APP_STORE_URL || null,
  playStore: process.env.NEXT_PUBLIC_PLAY_STORE_URL || null,
} as const;

/** Same photo the tenant public hero uses when no banner is uploaded. */
export const TENANT_HERO_FALLBACK_IMAGE =
  "https://images.unsplash.com/photo-1662285064441-bedb11ca7e47?q=80&w=1344&auto=format&fit=crop&ixlib=rb-4.1.0&ixid=M3wxMjA3fDB8MHxwaG90by1wYWdlfHx8fGVufDB8fHx8fA%3D%3D";

export const POWERED_BY_NAME = "PrismaForge";

/** Set to `/assets/images/prismaforge-logo.png` (or similar) when the mark is ready. */
export const POWERED_BY_LOGO_URL: string | null = null;
