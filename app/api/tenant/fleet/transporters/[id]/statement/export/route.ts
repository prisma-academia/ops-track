import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { transporterStatementFile } from "@/lib/fleet/statement-export";

/** FLT-005 follow-up: a transporter's monthly statement as CSV or PDF (?month=YYYY-MM&format=csv|pdf). Audited. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key, module: "FLEET" },
  query: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), format: z.enum(["csv", "pdf"]).default("pdf") }),
  handler: async ({ actor, params, query, meta }) => {
    const res = await transporterStatementFile(actor.tenantId, params.id, query.format, query.month);
    await audit({ module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, action: "transporter_statement.export", tenantId: actor.tenantId, targetType: "Transporter", targetId: params.id, after: { month: query.month ?? null, format: query.format }, ip: meta.ip, userAgent: meta.userAgent });
    return res;
  },
});
