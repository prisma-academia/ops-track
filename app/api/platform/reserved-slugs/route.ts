import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { ReservedSlugInput, addReservedSlug, listReservedSlugs } from "@/lib/tenant/reserved-slugs";

/** SEC-016: workspace addresses staff have blocked from sign-up and the console. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  handler: async () => ({ slugs: await listReservedSlugs() }),
});

/** SEC-016: block an address (a brand, a look-alike, a name held for a customer). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_WRITE.key },
  body: ReservedSlugInput,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const row = await addReservedSlug(body);
    await audit({ actorType: "PLATFORM_USER", actorId: actor.userId, tenantId: null, action: "reserved_slug.add", targetType: "ReservedSlug", targetId: row.slug, after: { slug: row.slug, reason: row.reason }, ip: meta.ip, userAgent: meta.userAgent });
    return { slug: row };
  },
});
