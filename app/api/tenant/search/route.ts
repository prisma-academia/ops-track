import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { SearchQuery, searchEntities } from "@/lib/search/entities";

/**
 * UX-005 (`todov1/11` §3.4): ⌘K entity search and quick actions. Searches
 * only the kinds the person may open (module and page permission), at most a
 * few of each; with fewer than 2 characters it returns the actions alone.
 */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  query: SearchQuery,
  rateLimit: RATE_PRESETS.ENTITY_SEARCH,
  handler: async ({ actor, query }) => searchEntities(actor, query.q),
});
