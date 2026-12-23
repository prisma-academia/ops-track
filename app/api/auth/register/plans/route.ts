import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { wizardPlans } from "@/lib/billing/suggest-plan";

/**
 * SS-002: plans on sale and the one suggested for what the sign-up wizard
 * was told (modules, stations, trucks). Public: the visitor has no account
 * yet. Prices only; nothing about other workspaces.
 */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.SIGNUP_LOOKUP,
  query: z.object({
    modules: z.string().max(40).default("STATION").transform((s) => [...new Set(s.split(",").map((m) => m.trim().toUpperCase()))].filter((m): m is "STATION" | "FLEET" => m === "STATION" || m === "FLEET")),
    stations: z.coerce.number().int().min(0).max(10_000).default(1),
    trucks: z.coerce.number().int().min(0).max(100_000).default(0),
  }),
  handler: async ({ query }) => wizardPlans({ modules: query.modules.length ? query.modules : ["STATION"], stations: query.stations, trucks: query.trucks }),
});
