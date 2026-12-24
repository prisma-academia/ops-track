import { defineRoute } from "@/lib/api/define-route";
import { mfaStatus } from "@/lib/auth/mfa";
import { getTenantMfaPolicy } from "@/lib/auth/tenant-mfa-settings";
import { tenantMfaRequiredFor } from "@/lib/auth/tenant-mfa-policy";

/** ID-005: is two-step sign-in on for me, and how many recovery codes are left? Q5: and does the workspace require it for me? */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => {
    const [s, policy] = await Promise.all([mfaStatus({ type: "TENANT", id: actor.userId }), getTenantMfaPolicy(actor.tenantId)]);
    return { enabled: !!s.enabledAt, enabledAt: s.enabledAt, recoveryLeft: s.recoveryLeft, policy, required: tenantMfaRequiredFor(policy, actor) };
  },
});
