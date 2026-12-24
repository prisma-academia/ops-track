import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { requireTenantStepUp } from "@/lib/auth/step-up";
import { DomainError } from "@/lib/api/domain-error";
import { tenantScope, tenantUsersRepo } from "@/lib/db/repositories";
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS, ScopedLimitBody, approvalLimitStations, listUserApprovalLimits, setUserApprovalLimit } from "@/lib/auth/approval-limits";

const owner = { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can set approval limits." } as const;

/** ID-002 follow-up: a user's approval limits per expense category or station, and what can be picked (owner). */
export const GET = defineRoute({
  auth: owner,
  handler: async ({ actor, params }) => {
    const target = await tenantUsersRepo(tenantScope()).requireForApproval(params.id);
    const [limits, stations] = await Promise.all([listUserApprovalLimits(actor.tenantId, target.id), approvalLimitStations(actor.tenantId)]);
    return { limits, stations, categories: EXPENSE_CATEGORIES.map((c) => ({ value: c, label: EXPENSE_CATEGORY_LABELS[c] })) };
  },
});

/** ID-002 follow-up: add or change one category or station limit (owner, fresh code, audited user.approval_limit_scoped). */
export const PUT = defineRoute({
  auth: owner,
  body: ScopedLimitBody,
  handler: async ({ actor, params, body, meta }) => {
    const target = await tenantUsersRepo(tenantScope()).requireForApproval(params.id);
    if (target.isOwner) throw new DomainError(409, "owner_protected", "The owner has no approval limit.");
    await requireTenantStepUp(actor.userId); // Q31: approval limits need a fresh code
    const r = await setUserApprovalLimit({ tenantId: actor.tenantId, userId: target.id, actorId: actor.userId, limit: body });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, action: "user.approval_limit_scoped", tenantId: actor.tenantId, targetType: "TenantUser", targetId: target.id, before: { scope: body.kind, label: r.label, amount: r.before }, after: { scope: body.kind, label: r.label, amount: r.after, limitId: r.id }, ip: meta.ip, userAgent: meta.userAgent });
    return { limits: await listUserApprovalLimits(actor.tenantId, target.id) };
  },
});
