import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { consoleSearch } from "@/lib/platform/console-search";

/** CON-003 / CON-004: console ⌘K search (workspaces, invoice numbers, support tickets; each by permission). */
export const GET = defineRoute({
  auth: { kind: "platform" },
  rateLimit: { name: "console-search", limit: 120, windowSeconds: 60 },
  query: z.object({ q: z.string().max(80).default("") }),
  handler: async ({ actor, query }) => consoleSearch(actor, query.q),
});
