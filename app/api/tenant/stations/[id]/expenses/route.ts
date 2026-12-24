import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { announceExpenseSubmitted } from "@/lib/notifications/action-links";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

/** The station's expenses, newest first (?status=, ?page= for offset paging with who recorded and approved). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_EXPENSES_READ.key, module: "STATION" },
  handler: async ({ params, request }) => {
    const q = new URL(request.url).searchParams;
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    const status = q.get("status") || undefined;
    if (q.has("page")) {
      const { page, take, skip } = parseOffsetPagination(q);
      const { totalCount, rows } = await repo.expensesPage(params.id, status, { take, skip });
      return ok(rows, buildOffsetPageMeta(totalCount, page, take));
    }
    return repo.expenses(params.id, status);
  },
});

// The fields are checked below (as before), and the enums by the database.
const Body = z.object({ amount: z.any(), category: z.any(), description: z.any(), paymentMethod: z.any() });

/** Record a station expense for approval. NOT-005: approvers get a one-tap approval link. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_EXPENSES_WRITE.key, module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    const { amount, category, description, paymentMethod } = body;
    if (!amount || !category || !description || !paymentMethod) {
      throw new DomainError(400, "invalid_input", "Missing required fields.");
    }
    const expense = await repo.createExpense(params.id, { amount: Number(amount), category, description, paymentMethod }, actor.userId);
    await announceExpenseSubmitted(expense);
    return expense;
  },
});
