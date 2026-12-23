import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { voidExpense } from "@/lib/finance/expense-approval";

/**
 * FIN-004 (L11): void an approved station expense with a reason. Reverses its
 * journal and payment entry; not by the person who recorded it; amounts at or
 * above the policy threshold need the owner.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_EXPENSES_WRITE.key, module: "STATION" },
  body: z.object({ reason: z.string().trim().min(3, "Give a reason for voiding the expense.").max(500) }),
  handler: async ({ actor, body, params, meta }) => {
    const id = (params as { id: string }).id;
    const { expense, changed } = await voidExpense(actor, { expenseId: id, reason: body.reason, permission: PERMISSIONS.TENANT_EXPENSES_WRITE.key, context: "STATION" });
    if (changed) {
      await audit({
        actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
        action: "expense.void", targetType: "Expense", targetId: id,
        before: { status: "APPROVED" }, after: { status: expense.status, reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent,
      });
    }
    return { expense };
  },
});
