import { defineRoute } from "@/lib/api/define-route";
import { InboundEmailInput, ingestInboundEmail } from "@/lib/support/desk";

/**
 * CON-009: inbound support e-mail from the mail gateway (JSON, shared token in
 * `x-webhook-token`). Threads a reply onto its ticket ("[#123]" in the subject,
 * or the sender's open ticket), otherwise opens a new ticket. Deduped on the
 * message id, so the gateway may retry.
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  csrf: false,
  idempotent: false,
  body: InboundEmailInput,
  handler: async ({ request, body }) => ingestInboundEmail(request, body),
});
