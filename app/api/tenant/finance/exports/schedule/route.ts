import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { MAX_RECIPIENTS, getExportSchedule, saveExportSchedule } from "@/lib/finance/export-schedule";

/** FIN-010: the monthly e-mail of the books to the accountant (who, which format, which day, last sent). */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key, PERMISSIONS.TENANT_FLEET_LEDGER_READ.key], forbiddenMessage: "You need profit report or ledger access to see the export schedule." },
  handler: async ({ actor }) => ({ schedule: await getExportSchedule(actor.tenantId) }),
});

/** Owner only: the books leave the workspace by e-mail. */
export const PUT = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can set up the monthly export e-mail." },
  body: z.object({
    enabled: z.boolean(),
    recipients: z.array(z.email().max(200)).max(MAX_RECIPIENTS),
    format: z.enum(["xlsx", "csv"]).default("xlsx"),
    sendOnDay: z.number().int().min(1).max(28).default(5),
  }),
  handler: async ({ actor, body, meta }) => {
    const { before, after } = await saveExportSchedule(actor.tenantId, body, actor.userId);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "ledger.export_schedule_update", targetType: "AccountingExportSchedule", targetId: actor.tenantId,
      before, after, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { schedule: after };
  },
});
