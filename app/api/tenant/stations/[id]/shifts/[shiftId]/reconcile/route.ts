import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { reconcileShift } from "@/lib/station/handlers/shift-reconcile";

/** Reconcile a closed shift. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  handler: (ctx) => reconcileShift(ctx),
});
