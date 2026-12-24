import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { getExportSchedule, sendAccountingExport } from "@/lib/finance/export-schedule";

/** FIN-010: send one month's books to the schedule's addresses now (owner only; doesn't change the monthly run). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can e-mail the books." },
  body: z.object({ period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "The period is a month, YYYY-MM.") }),
  rateLimit: { name: "accounting-export-email", limit: 5, windowSeconds: 60 * 60 },
  handler: async ({ actor, body, meta }) => {
    const schedule = await getExportSchedule(actor.tenantId);
    if (!schedule.recipients.length) throw new DomainError(409, "export_no_recipients", "Add the accountant's e-mail address first.");
    const sent = await sendAccountingExport(actor.tenantId, body.period, schedule.recipients, schedule.format);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "ledger.export_emailed", targetType: "Ledger",
      after: { period: sent.period, recipients: sent.recipients, files: sent.files, journalLines: sent.journalLines }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return sent;
  },
});
