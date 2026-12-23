import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { csvFilename, csvStreamResponse } from "@/lib/format/csv";
import { tenantFormatPrefs } from "@/lib/format/tenant";
import { statementRows } from "@/lib/client-portal/statement";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date.");

/** COM-004: the account statement as CSV (oldest first), for finance. */
export const GET = defineRoute({
  auth: { kind: "client", can: "billing" },
  query: z.object({ from: Day.optional(), to: Day.optional() }),
  handler: async ({ actor, query, meta }) => {
    const { timeZone } = await tenantFormatPrefs(actor.tenantId);
    await audit({ actorType: "CLIENT", actorId: actor.loginId, tenantId: actor.tenantId, action: "client.statement.exported", targetType: "Client", targetId: actor.clientId, after: { from: query.from ?? null, to: query.to ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return csvStreamResponse(
      csvFilename("statement"),
      ["When (UTC)", "What", "Details", "Reference", "Amount", "Balance after"],
      statementRows({ tenantId: actor.tenantId, clientId: actor.clientId, range: { from: query.from, to: query.to }, timeZone }),
    );
  },
});
