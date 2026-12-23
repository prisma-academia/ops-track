import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { correctDippingSession, CorrectSchema } from "@/lib/station/handlers/session-correct";

/** Correct a session's opening dip. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_DIPPINGS_WRITE.key, module: "STATION" },
  body: CorrectSchema,
  handler: (ctx) => correctDippingSession(ctx),
});
