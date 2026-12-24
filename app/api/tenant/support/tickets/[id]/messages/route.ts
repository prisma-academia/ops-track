import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { tenantReply } from "@/lib/support/desk";

/** CON-009: answer support on a ticket (reopens a resolved ticket). */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  body: z.object({ body: z.string().trim().min(1).max(10_000) }),
  handler: async ({ actor, params, body }) => tenantReply(actor, params.id, body.body),
});
