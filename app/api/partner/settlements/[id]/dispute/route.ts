import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { disputeSettlement } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: dispute a settlement waiting for approval (staff recompute it); Q20: or an approved one (staff accept it as an adjustment on the next statement, or reject it). */
export const POST = defineRoute({
  auth: { kind: "transporter", can: "disputes" },
  body: z.object({ reason: z.string().trim().min(5).max(2000) }),
  handler: async ({ actor, body, params, meta }) => disputeSettlement(actor, params.id, body.reason, meta),
});
