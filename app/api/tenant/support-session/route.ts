import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { endCurrentSupportSession } from "@/lib/auth/impersonation-session";

/**
 * ID-008: end the OpsTrack support ("view as") session this browser is in
 * (the workspace banner's "End" button). Signs this tab out; the console log
 * shows the session as ended. Public auth on purpose: a view-only support
 * session refuses every other mutation in the tenant guard, and this reads
 * and checks the support session itself (409 when this browser isn't in one).
 */
export const DELETE = defineRoute({
  auth: { kind: "public" },
  idempotent: false,
  handler: async ({ meta }) => {
    const r = await endCurrentSupportSession();
    await audit({ actorType: "PLATFORM_USER", actorId: r.platformUserId, tenantId: r.tenantId, action: "impersonation.end", targetType: "ImpersonationLog", targetId: r.id, after: { endedFrom: "workspace" }, impersonationId: r.id, ip: meta.ip, userAgent: meta.userAgent });
    return { ended: true, redirect: "/admin/auth/login" };
  },
});
