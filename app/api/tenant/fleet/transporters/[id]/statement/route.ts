import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { DomainError } from "@/lib/api/errors";
import { defineRoute } from "@/lib/api/define-route";
import { transporterStatement } from "@/lib/fleet/settlement";

/** FLT-005 (US-10.2): statement for ?from=YYYY-MM-DD&to=YYYY-MM-DD (to exclusive; default this month). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key, module: "FLEET" },
  query: z.object({ from: z.string().optional(), to: z.string().optional() }),
  handler: async ({ actor, params, query }) => {
    const now = new Date();
    const parse = (v: string | undefined, fallback: Date) => {
      if (!v) return fallback;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new DomainError(400, "validation_error", "Dates are YYYY-MM-DD.");
      return new Date(`${v}T00:00:00Z`);
    };
    const from = parse(query.from, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)));
    const to = parse(query.to, new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)));
    if (to <= from) throw new DomainError(400, "validation_error", "The end date must be after the start date.");
    return transporterStatement(actor.tenantId, params.id, from, to);
  },
});
