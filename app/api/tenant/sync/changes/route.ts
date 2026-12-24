import { defineRoute } from "@/lib/api/define-route";
import { ChangesQuery, syncChanges } from "@/lib/sync/changes";

/** ARCH-009: a station's tanks, pumps, nozzles, prices, days and shifts: a snapshot, or what changed since a cursor. */
export const GET = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  query: ChangesQuery,
  handler: async ({ actor, query }) => syncChanges(actor, query),
});
