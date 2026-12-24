import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { voidExpense } from "@/lib/finance/expense-approval";

/** FIN-004 (L11): void an approved fleet expense with a reason (reverses its journal and payment entry). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_FLEET_LEDGER_WRITE.key, module: "FLEET" },
  body: z.object({ reason: z.string().trim().min(3, "Give a reason for voiding the expense.").max(500) }),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { expenseId: string }).expenseId;
    const { expense, changed } = await voidExpense(actor, { expenseId: id, reason: body.reason, permission: PERMISSIONS.TENANT_FLEET_LEDGER_WRITE.key, context: "FLEET" });
    if (changed) {
      await audit({
        module: "FLEET", actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
        action: "expense.void", targetType: "Expense", targetId: id,
        before: { status: "APPROVED" }, after: { status: expense.status, reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent,
      });
    }
    return { expense };
  },
});
