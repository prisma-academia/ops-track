import { defineRoute } from "@/lib/api/define-route";
import { acceptLegal, AcceptLegalInput, legalStatus } from "@/lib/legal/acceptance";

/** CON-014: the owner accepts a published legal document version for the workspace (kept with who, when and from where). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can accept legal documents for the workspace." },
  body: AcceptLegalInput,
  handler: async ({ actor, body, meta }) => {
    const { created } = await acceptLegal(actor, body, meta);
    return { created, status: await legalStatus(actor) };
  },
});
