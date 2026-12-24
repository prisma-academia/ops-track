import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { requireTenantFreshCode } from "@/lib/auth/step-up";
import { OwnershipTransferBody, transferOwnership } from "@/lib/auth/ownership";

/**
 * Q31 follow-up: the owner hands workspace ownership to an active colleague.
 * Needs a fresh authenticator code (two-step sign-in must be on) and the new
 * owner's e-mail typed to confirm. Audited tenant.ownership_transfer.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can hand over ownership." },
  body: OwnershipTransferBody,
  handler: async ({ actor, params, body, meta }) => {
    await requireTenantFreshCode(actor.userId);
    const r = await transferOwnership(actor, params.id, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tenant.ownership_transfer",
      tenantId: actor.tenantId,
      targetType: "TenantUser",
      targetId: r.toUserId,
      before: { ownerUserId: r.fromUserId },
      after: { ownerUserId: r.toUserId, formerOwnerKeepsAccess: r.keepAccess },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { transferred: true, ownerUserId: r.toUserId, keepAccess: r.keepAccess };
  },
});
