import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { CreateStationSchema, createStation, listStations } from "@/lib/station/station-admin";

/** The workspace's stations in the active organisation, with today's sales and stock (?page=, ?salesMin/Max, ?stockMin/Max, ?stationId=). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, request }) => listStations(actor, request),
});

/** Create a station (code allocated per state) with its managers. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  body: CreateStationSchema,
  handler: async ({ actor, body, meta }) => createStation(actor, body, meta),
});
