import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { TenantMfaPolicyBody } from "@/lib/auth/tenant-mfa-policy";
import { setTenantMfaPolicy, tenantMfaCoverage } from "@/lib/auth/tenant-mfa-settings";

/** Q5: who must use two-step sign-in in this workspace, and how many staff have it on (owner). */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can see the two-step sign-in policy." },
  handler: async ({ actor }) => tenantMfaCoverage(actor.tenantId),
});

/** Q5: the owner sets the policy (owners required by default); needs a fresh code (Q31). */
export const PUT = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can change the two-step sign-in policy." },
  body: TenantMfaPolicyBody,
  handler: async ({ actor, body, meta }) => {
    await requireTenantStepUp(actor.userId);
    const r = await setTenantMfaPolicy(actor.tenantId, body.policy);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "tenant.mfa_policy", targetType: "Tenant", targetId: actor.tenantId, before: { policy: r.before }, after: { policy: r.after, mustEnrol: r.mustEnrol }, ip: meta.ip, userAgent: meta.userAgent });
    return tenantMfaCoverage(actor.tenantId);
  },
});
