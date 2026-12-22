import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnSettlement } from "@/lib/fleet/settlement";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approve") }),
  z.object({ action: z.literal("dispute"), reason: z.string().trim().min(3).max(2000) }),
]);

/** FLT-005: approve (someone other than the preparer) or record a dispute. */
export async function PATCH(request: Request, { params }: { params: Promise<{ settlementId: string }> }) {
  try {
    await requireCsrf(request);
    const { settlementId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_FLEET_PAYMENTS_WRITE.key, "FLEET");
    const body = Body.parse(await request.json());
    const settlement = await actOnSettlement(actor, settlementId, body);
    const meta = requestMeta(request);
    await audit({
      module: "FLEET",
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `trip_settlement.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "TripSettlement",
      targetId: settlement.id,
      after: body as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok({ settlement });
  } catch (e) {
    return handleError(e);
  }
}
