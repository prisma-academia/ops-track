import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { correctSessionClosing, CorrectDippingSchema } from "@/lib/station/handlers/closing-correct";

/** Correct a closing dip on a session. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION", ownerOnly: true, forbiddenMessage: "Only the workspace owner can correct a published dipping." },
  body: CorrectDippingSchema,
  handler: (ctx) => correctSessionClosing(ctx),
});
