import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { checkSlug, suggestSlugs } from "@/lib/tenant/slug-availability";

/**
 * SS-002: live workspace-address check for the sign-up wizard (it runs on the
 * account host, where /api/platform/* is not served). When the address is
 * taken, a few free alternatives based on the company name come back too.
 */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.SIGNUP_LOOKUP,
  query: z.object({ slug: z.string().max(64).default(""), name: z.string().max(200).optional() }),
  handler: async ({ query }) => {
    const result = await checkSlug(query.slug, Date.now(), { selfServe: true });
    const suggestions = result.available || result.reason === "missing" ? [] : await suggestSlugs(result.slug, query.name);
    return { ...result, suggestions };
  },
});
