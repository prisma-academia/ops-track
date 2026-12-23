import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { defineRoute } from "@/lib/api/define-route";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { OpenShiftInput, openShift } from "@/lib/station/shifts";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

/** The station's shift logs, newest first (?page= for offset paging, else ?cursor=). */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_READ.key, module: "STATION" },
  handler: async ({ params, request }) => {
    const q = new URL(request.url).searchParams;
    const repo = stationAssetsRepo(tenantScope());
    await repo.requireStation(params.id);
    if (q.has("page")) {
      const { page, take, skip } = parseOffsetPagination(q);
      const { totalCount, rows } = await repo.shiftLogsPage(params.id, { take, skip });
      return ok(rows, buildOffsetPageMeta(totalCount, page, take));
    }
    const { cursor, take } = parsePagination(q);
    const rows = await repo.shiftLogs(params.id, { take, cursor });
    return ok(rows, buildPageMeta(rows, take));
  },
});

/** Open a shift on a nozzle. ARCH-009: the same service runs for offline sync (shift.open). */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  body: OpenShiftInput,
  handler: async ({ actor, body, params, meta }) => {
    const result = await openShift(actor, params.id, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "shift.open",
      tenantId: actor.tenantId,
      targetType: "ShiftLog",
      targetId: result.shiftLog.id,
      after: { attendantId: body.attendantId, nozzleId: body.nozzleId } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return result;
  },
});
