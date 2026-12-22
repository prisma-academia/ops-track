import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { prepareSettlement } from "@/lib/fleet/settlement";

/** FLT-005: compute (or recompute) a finished trip's settlement. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, "FLEET");
    const settlement = await prepareSettlement(actor, id);
    const meta = requestMeta(request);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "trip_settlement.prepare",
      tenantId: actor.tenantId,
      targetType: "TripSettlement",
      targetId: settlement.id,
      after: { transportId: id, feeGross: Number(settlement.feeGross), deductionsTotal: Number(settlement.deductionsTotal), feeNet: Number(settlement.feeNet) } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ settlement });
  } catch (e) {
    return handleError(e);
  }
}
