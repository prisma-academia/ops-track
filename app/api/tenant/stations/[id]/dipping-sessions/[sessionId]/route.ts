import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { getDippingSession, completeDippingSession } from "@/lib/station/handlers/dipping-session";

/** PRC-002: the session's running price and whether a price-change reading is due. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_READ.key, module: "STATION" },
  handler: (ctx) => getDippingSession(ctx),
});

/** Complete a dipping session. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  handler: (ctx) => completeDippingSession(ctx),
});
