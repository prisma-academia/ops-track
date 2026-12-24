import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { MAX_MONTHLY_BUDGET_USD } from "@/lib/ai/tenant-api";
import { auditOps } from "@/lib/ops/audit";
import { setWorkspaceAiBudget } from "@/lib/platform/ai-ops";

const AiBudgetBody = z.object({
  tenantId: z.string().trim().min(1).max(64),
  monthlyBudgetUsd: z.number().min(0).max(MAX_MONTHLY_BUDGET_USD),
  reason: z.string().trim().min(5).max(500),
});

/** CON-013 (follow-up): set one workspace's monthly AI budget from AI ops (settings-write, reason required, audited). */
export const PUT = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  body: AiBudgetBody,
  handler: async ({ request, actor, body }) => {
    const r = await setWorkspaceAiBudget(body.tenantId, body.monthlyBudgetUsd);
    await auditOps(request, actor, "ai.budget.set", { type: "TenantAiSettings", id: body.tenantId, tenantId: body.tenantId }, {
      before: { monthlyBudgetUsd: r.beforeUsd },
      after: { monthlyBudgetUsd: r.afterUsd, reason: body.reason },
    });
    return { tenantId: body.tenantId, monthlyBudgetUsd: r.afterUsd };
  },
});
