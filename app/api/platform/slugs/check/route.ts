import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { checkSlug } from "@/lib/tenant/slug-availability";

/** Is a workspace address free (sign-up and console forms)? */
export const GET = defineRoute({
  auth: { kind: "public" },
  query: z.object({ slug: z.string().optional() }),
  handler: async ({ query }) => checkSlug(query.slug ?? ""),
});
