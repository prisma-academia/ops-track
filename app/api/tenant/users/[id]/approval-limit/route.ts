import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { DomainError } from "@/lib/api/domain-error";
import { tenantScope, tenantUsersRepo } from "@/lib/db/repositories";

const asNumber = (v: { toString(): string } | null) => (v != null ? Number(v.toString()) : null);

/** ID-002: the owner sets how much a user may approve (null = up to the owner threshold). */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can set approval limits." },
  body: z.object({ approvalLimit: z.number().min(0).max(1_000_000_000).nullable() }),
  handler: async ({ actor, params, body, meta }) => {
    const users = tenantUsersRepo(tenantScope());
    const target = await users.requireForApproval(params.id);
    if (target.isOwner) throw new DomainError(409, "owner_protected", "The owner has no approval limit.");
    await requireTenantStepUp(actor.userId); // Q31: approval limits need a fresh code
    const approvalLimit = asNumber(await users.setApprovalLimit(target.id, body.approvalLimit));
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "user.approval_limit", tenantId: actor.tenantId, targetType: "TenantUser", targetId: target.id, before: { approvalLimit: asNumber(target.approvalLimit) }, after: { approvalLimit: body.approvalLimit }, ip: meta.ip, userAgent: meta.userAgent });
    return { approvalLimit };
  },
});
