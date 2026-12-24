import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { applyExpenseStatus, assertExpenseDecision } from "@/lib/finance/expense-approval";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

const UpdateExpenseSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]),
  bankAccountId: z.string().nullable().optional(),
  remark: z.string().optional(),
});

/** FIN-004: approve or reject a station expense (legal transitions only, separation of duties, owner above the policy threshold). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_EXPENSES_WRITE.key, module: "STATION" },
  body: UpdateExpenseSchema,
  handler: async ({ actor, body, params, meta }) => {
    const { id: stationId, expenseId } = params;
    const scope = tenantScope();
    const repo = stationAssetsRepo(scope);
    await repo.requireStation(stationId);
    const expense = await repo.requireExpense(stationId, expenseId);
    await assertExpenseDecision(actor, expense, body.status, PERMISSIONS.TENANT_EXPENSES_WRITE.key);
    await applyExpenseStatus(scope.db, { expenseId, tenantId: actor.tenantId, actorUserId: actor.userId, status: body.status, bankAccountId: body.bankAccountId });
    const updatedExpense = await repo.expense(expenseId);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "expense.update",
      tenantId: actor.tenantId,
      targetType: "Expense",
      targetId: expense.id,
      after: { status: updatedExpense?.status } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { expense: updatedExpense };
  },
});
