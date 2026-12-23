import { z } from "zod";
import { requireClientActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { decideFill } from "@/lib/commercial/fill-approval";

const Body = z.object({ approve: z.boolean(), note: z.string().trim().max(500).optional() });

/** COM-002: the client admin approves or declines a fill waiting at the pump. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireClientActor();
    const body = Body.parse(await request.json());
    const result = await decideFill({ tenantId: actor.tenantId, clientId: actor.clientId, orderId: id, approve: body.approve, note: body.note });
    const meta = requestMeta(request);
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: body.approve ? "client.fuel_order.approved" : "client.fuel_order.declined", targetType: "ClientFuelOrder", targetId: id, ip: meta.ip, userAgent: meta.userAgent });
    return ok(result);
  } catch (e) {
    return handleError(e);
  }
}
