import { defineRoute } from "@/lib/api/define-route";
import { legalStatus } from "@/lib/legal/acceptance";

/** CON-014: the legal documents in force and whether this workspace has accepted them. */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => legalStatus(actor),
});
