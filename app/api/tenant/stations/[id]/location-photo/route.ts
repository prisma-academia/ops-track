import { PERMISSIONS } from "@/lib/auth/permissions";
import { defineRoute } from "@/lib/api/define-route";
import { UpdateLocationPhotoSchema, updateStationLocationPhoto } from "@/lib/station/station-admin";

/** Save the station's photo and position captured on site (station-info staff lose the right once used). */
export const PATCH = defineRoute({
  auth: {
    kind: "tenant",
    module: "STATION",
    anyOf: [PERMISSIONS.TENANT_STATION_INFO_UPDATE.key, PERMISSIONS.TENANT_STATIONS_WRITE.key],
    forbiddenMessage: "You do not have permission to update station information.",
  },
  body: UpdateLocationPhotoSchema,
  handler: async ({ actor, body, params, meta }) => updateStationLocationPhoto(actor, params.id, body, meta),
});
