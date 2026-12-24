import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { RecordDipInput } from "@/lib/station/dips";
import { recordStationDip, listStationDippings } from "@/lib/station/handlers/dippings";

/** Record a tank dip. ARCH-009: the same service runs for offline sync (dip.record). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  body: RecordDipInput,
  handler: (ctx) => recordStationDip(ctx),
});

/** The station's dip history (?page= for one merged, paged list). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_READ.key, module: "STATION" },
  handler: (ctx) => listStationDippings(ctx),
});
