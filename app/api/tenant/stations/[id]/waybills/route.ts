import { PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { resolveWaybillTransportInfo } from "@/lib/waybill-transport";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const mapAllocation = (a: any) => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const transport = a.delivery?.transport || a.waybill?.allocations?.find((wa: any) => wa.delivery?.transport)?.delivery?.transport;
  const tInfo = resolveWaybillTransportInfo(transport, a.waybill);
  return {
    ...a,
    waybill: a.waybill
      ? {
          ...a.waybill,
          truckPlate: tInfo.truckPlate,
          driverName: tInfo.driverName,
          transportCompany: tInfo.transportCompany,
          isOneTime: tInfo.isOneTime,
          oneTimeTransporterName: tInfo.oneTimeTransporterName,
          oneTimeTruckPlate: tInfo.oneTimeTruckPlate,
          oneTimeDriverName: tInfo.oneTimeDriverName,
        }
      : a.waybill,
  };
};

/** Waybill allocations to the station with the transport behind each (?page= for offset paging, else all). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ params, request }) => {
    const q = new URL(request.url).searchParams;
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    if (q.has("page")) {
      const { page, take, skip } = parseOffsetPagination(q);
      const { totalCount, rows } = await repo.waybillAllocationsPage(params.id, { take, skip });
      return ok(rows.map(mapAllocation), buildOffsetPageMeta(totalCount, page, take));
    }
    return (await repo.waybillAllocations(params.id)).map(mapAllocation);
  },
});
