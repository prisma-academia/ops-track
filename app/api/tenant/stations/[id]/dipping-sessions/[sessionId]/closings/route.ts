import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { recordSessionClosing, CloseSessionSchema } from "@/lib/station/handlers/session-closings";

/** Record a closing dip on a session (and the sale it generates). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  body: CloseSessionSchema,
  handler: (ctx) => recordSessionClosing(ctx),
});
