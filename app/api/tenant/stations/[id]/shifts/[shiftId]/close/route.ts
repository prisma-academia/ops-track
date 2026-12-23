import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { closeShift, CloseShiftInput } from "@/lib/station/shifts";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string; shiftId: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: stationId, shiftId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_SHIFTS_WRITE.key, "STATION");
    const body = CloseShiftInput.parse(await request.json());
    const meta = requestMeta(request);

    const { shift, litersSold } = await closeShift(actor, stationId, shiftId, body);

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "shift.close",
      tenantId: actor.tenantId,
      targetType: "ShiftLog",
      targetId: shiftId,
      after: {
        closingMeter: body.closingMeter,
        litersSold,
        declaredCash: body.declaredCash,
        declaredPos: body.declaredPos,
        declaredTransfer: body.declaredTransfer,
      } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ shiftLog: shift });
  } catch (e) {
    return handleError(e);
  }
}
