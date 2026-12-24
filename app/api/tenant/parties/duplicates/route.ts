import { defineRoute } from "@/lib/api/define-route";
import { duplicateSuggestions } from "@/lib/parties/service";
import { PARTY_READ_ANY_OF } from "@/lib/parties/access";

/** DM-004 dedupe assistant: pairs that look like one business (same TIN, RC number, name, phone or email), best first. */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: PARTY_READ_ANY_OF },
  handler: async ({ actor }) => ({ suggestions: await duplicateSuggestions(actor.tenantId) }),
});
