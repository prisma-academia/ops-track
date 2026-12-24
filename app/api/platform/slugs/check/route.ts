import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { checkSlug } from "@/lib/tenant/slug-availability";

/**
 * Is a workspace address free (console forms)? SEC-016: console staff only;
 * self-serve sign-up checks addresses through its own auth route. The result
 * includes the brand-like review flag, which the console shows.
 */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_TENANTS_READ.key },
  query: z.object({ slug: z.string().max(100).optional() }),
  handler: async ({ query }) => checkSlug(query.slug ?? ""),
});
