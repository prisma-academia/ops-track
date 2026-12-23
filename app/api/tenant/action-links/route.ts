import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { redeemActionLink } from "@/lib/notifications/action-links";

/** Password re-entry is behind this route, so wrong guesses are limited per user. */
const ACTION_LINK_RATE = { name: "action-link", limit: 20, windowSeconds: 15 * 60 };

/**
 * NOT-005 (US-15.3): approve or reject from a notification link. The token
 * travels in the body (not the URL) so it stays out of access logs. The
 * caller must be signed in as the person the link was sent to; every
 * approval rule is checked again, and large amounts need the password.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  rateLimit: ACTION_LINK_RATE,
  body: z.object({
    token: z.string().min(20).max(200),
    decision: z.enum(["approve", "reject"]),
    password: z.string().max(200).optional().nullable(),
  }),
  response: z.object({ expenseId: z.string(), status: z.enum(["APPROVED", "REJECTED"]) }),
  handler: async ({ actor, body, meta }) => redeemActionLink(actor, body, meta),
});
