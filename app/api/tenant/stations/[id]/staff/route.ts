import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

/** Staff assigned to the station. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ params }) => {
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    return repo.staff(params.id);
  },
});
