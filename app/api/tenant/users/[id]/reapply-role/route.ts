import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { reapplyRole } from "@/lib/auth/role-drift";
import { requireTenantStepUp } from "@/lib/auth/step-up";

const Keys = z.array(z.string().min(1).max(120)).max(500);

/**
 * ID-007 (US-2.6): re-apply a user's recorded role template in one module.
 * `expect` is the difference the admin was shown; if it no longer matches,
 * nothing changes (409 role_drift_changed). Audited as tenant_user.reapply_role.
 */
export const POST = defineRoute({
  auth: { kind: "tenant" },
  body: z.object({ module: z.enum(["STATION", "FLEET"]), expect: z.object({ added: Keys, missing: Keys }) }),
  handler: async ({ actor, body, params, meta }) => {
    const { id } = params as { id: string };
    await requireTenantStepUp(actor.userId); // Q31: role changes need a fresh code
    return reapplyRole({ actor, userId: id, module: body.module, expect: body.expect, meta });
  },
});
