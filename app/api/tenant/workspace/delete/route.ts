import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { revokeAllSessionsForTenant } from "@/lib/auth/session";
import { DELETION_REASONS, requestWorkspaceDeletion } from "@/lib/tenant/exit";

/**
 * BIL-011: the owner deletes their workspace (password + typed address). It
 * closes now and is deleted after the cooling-off window; every session ends.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the workspace owner can delete the workspace." },
  rateLimit: { name: "workspace-delete", limit: 5, windowSeconds: 15 * 60 },
  idempotent: false,
  body: z.object({
    password: z.string().min(1).max(200),
    confirm: z.string().min(1).max(100),
    reason: z.enum(DELETION_REASONS),
    comment: z.string().max(1000).optional(),
  }),
  handler: async ({ actor, body, meta }) => {
    const result = await requestWorkspaceDeletion({ tenantId: actor.tenantId, userId: actor.userId, password: body.password, confirm: body.confirm, reason: body.reason, comment: body.comment });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "workspace.delete.request",
      targetType: "Tenant",
      targetId: actor.tenantId,
      after: { reason: body.reason, comment: body.comment ?? null, ...result },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    await revokeAllSessionsForTenant(actor.tenantId);
    return result;
  },
});
