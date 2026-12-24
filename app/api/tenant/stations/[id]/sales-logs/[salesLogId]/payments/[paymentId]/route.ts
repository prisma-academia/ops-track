import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { patchSalesPayment, PatchPaymentSchema, deleteSalesPayment } from "@/lib/station/handlers/sales-log-payment";

/** Approve or reject one POS or transfer payment on a sale. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  body: PatchPaymentSchema,
  handler: (ctx) => patchSalesPayment(ctx),
});

/** Remove one payment from a sale. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  handler: (ctx) => deleteSalesPayment(ctx),
});
