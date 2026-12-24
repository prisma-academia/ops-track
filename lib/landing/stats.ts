import { unstable_cache } from "next/cache";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";

export type LandingStats = { trucks: number; stations: number; transports: number; tanks: number };

/**
 * Platform-wide marketing counters (PLAT-004). Cross-tenant by design, so the
 * platform context is bound explicitly (the marketing host has no tenant
 * context), and the result is cached for an hour instead of hitting the
 * database on every landing-page view.
 */
export const getLandingStats = unstable_cache(
  async (): Promise<LandingStats> =>
    runWithContext({ mode: "platform", tenantId: null }, async () => {
      const [trucks, stations, transports, tanks] = await Promise.all([
        prisma.truck.count(),
        prisma.station.count(),
        prisma.transport.count(),
        prisma.tank.count(),
      ]);
      return { trucks, stations, transports, tanks };
    }),
  ["landing-stats-v1"],
  { revalidate: 3600, tags: ["landing-stats"] },
);
