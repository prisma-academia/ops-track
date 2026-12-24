import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { editShift, EditShiftSchema } from "@/lib/station/handlers/shift-edit";

/** Edit a shift's meters and declared takings. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  body: EditShiftSchema,
  handler: (ctx) => editShift(ctx),
});
