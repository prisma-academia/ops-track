import { defineRoute } from "@/lib/api/define-route";
import { RateInput, rateTicket } from "@/lib/support/desk";

/** CON-009: rate how support handled a resolved ticket (1–5, once). */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  body: RateInput,
  handler: async ({ actor, params, body }) => rateTicket(actor, params.id, body),
});
