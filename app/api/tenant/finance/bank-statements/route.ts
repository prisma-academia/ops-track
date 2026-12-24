import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { importStatement } from "@/lib/finance/bank-reconciliation";

/** FIN-007 (US-4.3): import a bank statement (CSV text) into an account's reconciliation. */
export const POST = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key, PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_WRITE.key], forbiddenMessage: "You need bank account rights to import statements." },
  body: z.object({
    bankAccountId: z.string().min(1),
    fileName: z.string().trim().min(1).max(200),
    content: z.string().min(1).max(3_000_000, "The file is too large: export a shorter period (up to about 3 MB)."),
  }),
  rateLimit: { name: "bank-statement-import", limit: 30, windowSeconds: 15 * 60 },
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const result = await importStatement(actor, body);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "bank_statement.import", targetType: "BankStatement", targetId: result.statementId,
      after: { bankAccountId: body.bankAccountId, fileName: body.fileName, imported: result.imported, duplicates: result.duplicates, periodFrom: result.periodFrom, periodTo: result.periodTo },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return result;
  },
});
