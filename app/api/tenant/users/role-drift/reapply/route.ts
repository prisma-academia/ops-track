import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { BULK_REAPPLY_MAX, reapplyRoles } from "@/lib/auth/role-drift";
import { requireTenantStepUp } from "@/lib/auth/step-up";

const Keys = z.array(z.string().min(1).max(120)).max(500);

/**
 * ID-007 (US-2.6): re-apply recorded role templates to several users. Each
 * item carries the diff the admin was shown; items whose diff changed are
 * refused one by one (role_drift_changed) and the rest still apply. Each
 * change is audited as tenant_user.reapply_role.
 */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  body: z.object({
    items: z.array(z.object({ userId: z.string().min(1).max(100), module: z.enum(["STATION", "FLEET"]), expect: z.object({ added: Keys, missing: Keys }) })).min(1).max(BULK_REAPPLY_MAX),
  }),
  handler: async ({ actor, body, meta }) => {
    await requireTenantStepUp(actor.userId); // Q31: role changes need a fresh code
    return reapplyRoles({ actor, items: body.items, meta });
  },
});
