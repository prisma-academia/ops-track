import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { openDippingSession, OpenSessionSchema, listDippingSessions } from "@/lib/station/handlers/dipping-sessions";

/** Open a dipping session on a tank (opening dip in litres or cm). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  body: OpenSessionSchema,
  handler: (ctx) => openDippingSession(ctx),
});

/** The station's dipping sessions with their closings. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_READ.key, module: "STATION" },
  handler: (ctx) => listDippingSessions(ctx),
});
