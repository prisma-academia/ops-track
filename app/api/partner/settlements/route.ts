import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { portalSettlements } from "@/lib/fleet/transporter-portal/portal";

/** FLT-012: the transporter's trip settlements (waiting, approved, disputed) with every fee and deduction line. */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  query: z.object({ page: z.coerce.number().int().min(1).max(10_000).optional() }),
  handler: async ({ actor, query }) => portalSettlements(actor, { page: query.page }),
});
