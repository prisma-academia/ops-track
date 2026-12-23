import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { refreshTankForecasts, tankForecasts } from "@/lib/inventory/forecast";

/** INV-004 (AX-4): days of cover and the reorder suggestion per tank, most urgent first, each with its basis. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  query: z.object({ stationId: z.string().optional() }),
  handler: async ({ actor, query }) => ({ forecasts: await tankForecasts(actor.tenantId, { stationId: query.stationId }) }),
});

/** INV-004: work the forecasts out again now (the worker does it nightly). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  body: z.object({ stationId: z.string().optional().nullable() }),
  handler: async ({ actor, body }) => {
    const result = await refreshTankForecasts(actor.tenantId, { stationId: body.stationId });
    return { ...result, forecasts: await tankForecasts(actor.tenantId, { stationId: body.stationId }) };
  },
});
