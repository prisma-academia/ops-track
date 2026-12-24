import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { parseTripStatus, portalTrips } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: the transporter's trips, newest first (25 a page). */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  query: z.object({ status: z.string().optional(), page: z.coerce.number().int().min(1).max(10_000).optional() }),
  handler: async ({ actor, query }) => portalTrips(actor, { status: parseTripStatus(query.status), page: query.page }),
});
