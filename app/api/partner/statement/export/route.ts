import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { transporterStatementFile } from "@/lib/fleet/statement-export";

/** FLT-012 follow-up: the signed-in transporter's monthly statement as CSV or PDF (?month=YYYY-MM&format=csv|pdf). */
export const GET = defineRoute({
  auth: { kind: "transporter" },
  query: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional(), format: z.enum(["csv", "pdf"]).default("pdf") }),
  handler: async ({ actor, query, meta }) => {
    const res = await transporterStatementFile(actor.tenantId, actor.transporterId, query.format, query.month);
    await audit({ module: "FLEET", actorType: "TRANSPORTER", actorId: actor.userId, action: "transporter_statement.export", tenantId: actor.tenantId, targetType: "Transporter", targetId: actor.transporterId, after: { month: query.month ?? null, format: query.format, via: "transporter_portal" }, ip: meta.ip, userAgent: meta.userAgent });
    return res;
  },
});
