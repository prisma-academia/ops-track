import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { deleteSalesLog } from "@/lib/station/handlers/sales-log";

/** Reviews must target a single POS or transfer payment, not the whole sale. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  handler: async () => {
    throw new DomainError(400, "review_per_payment", "Approve or reject each POS or transfer payment individually, not the whole sales report.");
  },
});

/** Delete a pending, draft or rejected sales log and its payments. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  handler: (ctx) => deleteSalesLog(ctx),
});
