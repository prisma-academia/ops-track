import { defineRoute } from "@/lib/api/define-route";
import { resetTenantMfa } from "@/lib/auth/mfa";
import { cutAccess } from "@/lib/auth/offboard";
import { audit } from "@/lib/auth/audit";
import { requireTenantStepUp } from "@/lib/auth/step-up";

/**
 * ID-005: the owner resets a staff member's authenticator (lost phone). They
 * are signed out everywhere and sign in with the password alone, then can set
 * it up again. An owner with two-step sign-in on confirms with a fresh code.
 */
export const DELETE = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the owner can reset someone's two-step sign-in." },
  idempotent: false,
  handler: async ({ actor, params, meta }) => {
    await requireTenantStepUp(actor.userId);
    const userId = await resetTenantMfa(actor, params.id);
    await cutAccess("TENANT", userId);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "tenant_user.mfa_reset", targetType: "TenantUser", targetId: userId, ip: meta.ip, userAgent: meta.userAgent });
    return { reset: true };
  },
});
