import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { roleDriftReport } from "@/lib/auth/role-drift";

/** ID-007 (US-2.6): users whose permissions differ from the role template they were given. */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  query: z.object({ module: z.enum(["STATION", "FLEET"]).optional() }),
  handler: async ({ actor, query }) => roleDriftReport(actor, { module: query.module }),
});
