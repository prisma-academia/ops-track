import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { tenantScope, tenantUsersRepo } from "@/lib/db/repositories";
import { listUserApprovalLimits, removeUserApprovalLimit } from "@/lib/auth/approval-limits";

/** ID-002 follow-up: remove one category or station limit (owner, fresh code, audited). */
export const DELETE = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can set approval limits." },
  handler: async ({ actor, params, meta }) => {
    const target = await tenantUsersRepo(tenantScope()).requireForApproval(params.id);
    await requireTenantStepUp(actor.userId); // Q31: approval limits need a fresh code
    const r = await removeUserApprovalLimit(actor.tenantId, target.id, params.limitId);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "user.approval_limit_scoped", tenantId: actor.tenantId, targetType: "TenantUser", targetId: target.id, before: { label: r.label, amount: r.amount, limitId: r.id }, after: { removed: true }, ip: meta.ip, userAgent: meta.userAgent });
    return { limits: await listUserApprovalLimits(actor.tenantId, target.id) };
  },
});
