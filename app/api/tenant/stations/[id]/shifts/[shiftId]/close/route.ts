import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { closeShift, CloseShiftInput } from "@/lib/station/shifts";

/** Close a shift: closing meter and the cash, POS and transfer declared. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_SHIFTS_WRITE.key, module: "STATION" },
  body: CloseShiftInput,
  handler: async ({ actor, body, params, meta }) => {
    const { id: stationId, shiftId } = params;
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
    return { shiftLog: shift };
  },
});
