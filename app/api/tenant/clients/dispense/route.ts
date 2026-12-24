import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { DISPENSE_AUTH } from "@/lib/commercial/dispense";
import { DispenseSchema, dispenseFill } from "@/lib/commercial/dispense-desk";
import { clientsRepo, tenantScope } from "@/lib/db/repositories";

/** The latest 50 client fills (?stationId= for one station). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_CLIENTS_READ.key },
  handler: async ({ request }) => ({ orders: await clientsRepo(tenantScope()).recentFills(new URL(request.url).searchParams.get("stationId")) }),
});

/**
 * SEC-007: dispensing on a client account is allowed for web users with
 * clients:write and for field staff who record sales on the mobile app
 * (shifts/reports write). ARCH-007: a retried submit with the same
 * Idempotency-Key replays the first result. 202 when the fill waits for the
 * client admin's approval.
 */
export const POST = defineRoute({
  auth: DISPENSE_AUTH,
  body: DispenseSchema,
  handler: async ({ actor, body, meta }) => dispenseFill(actor, body, meta),
});
