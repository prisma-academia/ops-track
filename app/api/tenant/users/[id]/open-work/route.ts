import { defineRoute } from "@/lib/api/define-route";
import { openWorkReport } from "@/lib/auth/hand-over";

/**
 * ID-006 (US-2.7): the open work a staff member holds (exceptions they own,
 * station days they are reviewing, unused approval links) and the colleagues
 * who can take it over when they are banned.
 */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor, params }) => openWorkReport(actor, params.id),
});
