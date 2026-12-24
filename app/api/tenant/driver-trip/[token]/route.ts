import { defineRoute } from "@/lib/api/define-route";
import { driverTripCard, withDriverLink } from "@/lib/fleet/driver-trip";

/** FLT-011: the driver's trip card, opened with the signed trip link (no account). */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: { name: "driver-trip-read", limit: 120, windowSeconds: 15 * 60 },
  handler: async ({ params }) => ({ trip: await withDriverLink((params as { token: string }).token, (link) => driverTripCard(link)) }),
});
