import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { portalStatement } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: the transporter's monthly statement (?month=YYYY-MM, default this month) and today's balance. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  query: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional() }),
  handler: async ({ actor, query }) => portalStatement(actor, query.month),
});
