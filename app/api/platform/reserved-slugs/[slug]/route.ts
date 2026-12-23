import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { removeReservedSlug } from "@/lib/tenant/reserved-slugs";

/** SEC-016: release a blocked address so it can be used again. */
export const DELETE = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  handler: async ({ actor, params, meta }) => {
    const row = await removeReservedSlug(decodeURIComponent(params.slug).toLowerCase());
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "reserved_slug.remove", targetType: "ReservedSlug", targetId: row.slug, before: { slug: row.slug, reason: row.reason }, ip: meta.ip, userAgent: meta.userAgent });
    return { removed: row.slug };
  },
});
