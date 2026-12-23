import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { UpdateStationSchema, deleteStation, stationDetail, updateStation } from "@/lib/station/station-admin";

/** A station with staff, tanks, pumps, latest prices and its ledger. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => stationDetail(actor, params.id),
});

/** Edit a station's details or managers. */
export const PATCH = defineRoute({
  auth: {
    kind: "tenant",
    module: "STATION",
    anyOf: [PERMISSIONS.TENANT_STATIONS_WRITE.key, PERMISSIONS.TENANT_STATION_INFO_UPDATE.key],
    forbiddenMessage: "You do not have permission to update station information.",
  },
  body: UpdateStationSchema,
  handler: async ({ actor, body, params, meta }) => updateStation(actor, params.id, body, meta),
});

/** Delete a station. */
export const DELETE = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_WRITE.key, module: "STATION" },
  handler: async ({ actor, params, meta }) => deleteStation(actor, params.id, meta),
});
