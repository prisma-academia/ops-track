import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { LOCK_KINDS, unlockAccount } from "@/lib/platform/sign-in-security";

/**
 * CON-012: lift a sign-in lockout from the console (Security & audit →
 * Sign-ins). Workspace staff and customers need tenants:write; console staff
 * need users:write. Reason required and audited (on the workspace's log too).
 */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: z.object({
    kind: z.enum(LOCK_KINDS),
    id: z.string().trim().min(1).max(64),
    reason: z.string().trim().min(5, "Say why (at least 5 characters).").max(300),
  }),
  handler: async ({ actor, body, meta }) => {
    if (body.kind === "PLATFORM" && !hasPermission(actor, PERMISSIONS.PLATFORM_USERS_WRITE.key)) {
      throw new DomainError(403, "forbidden", "Unlocking console staff needs the users:write permission.");
    }
    const r = await unlockAccount(body.kind, body.id);
    const targetType = body.kind === "PLATFORM" ? "PlatformUser" : body.kind === "TENANT" ? "TenantUser" : "Client";
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: r.tenantId, action: "security.account_unlock", targetType, targetId: r.id, after: { wasLockedUntil: r.wasLockedUntil, reason: body.reason }, ip: meta.ip, userAgent: meta.userAgent });
    return { unlocked: true, who: r.who };
  },
});
