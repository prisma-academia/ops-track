import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { editSalesLog, EditSalesLogSchema } from "@/lib/station/handlers/sales-log-edit";

/** Edit a sales log and its payments. */
export const PUT = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  body: EditSalesLogSchema,
  handler: (ctx) => editSalesLog(ctx),
});
