import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { decidePriceChange } from "@/lib/pricing/price-service";
import { notifyStationManagersPriceChange } from "@/lib/notifications/price-notifications";

const Body = z.object({ action: z.enum(["approve", "reject", "cancel"]), note: z.string().trim().max(500).optional().nullable() });

/** PRC-001: approve, reject or withdraw a proposed price change. */
export async function POST(request: Request, { params }: { params: Promise<{ changeId: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_PRICES_READ.key);
    const { changeId } = await params;
    const body = Body.parse(await request.json());
    const change = await prisma.$transaction((tx) => decidePriceChange(actor, changeId, body.action, body.note, tx));
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `price_change.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "PriceChange",
      targetId: change.id,
      after: { status: change.status, pricePerLiter: change.pricePerLiter, effectiveFrom: change.effectiveFrom, note: body.note ?? null } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    if (change.status === "APPROVED") {
      const station = await prisma.station.findUnique({ where: { id: change.stationId }, select: { id: true, name: true } });
      if (station) {
        await notifyStationManagersPriceChange({ tenantId: actor.tenantId, actorId: actor.userId, station, prices: { [change.productType]: Number(change.pricePerLiter) }, effectiveDate: change.effectiveFrom });
      }
    }
    return ok({ priceChange: change });
  } catch (e) {
    return handleError(e);
  }
}
