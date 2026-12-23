import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { setCreditHold } from "@/lib/commercial/collections";

const Body = z.object({ hold: z.boolean(), reason: z.string().trim().max(500).optional() });

/** FIN-003: put a client's credit on hold by hand, or release it. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_CLIENTS_WRITE.key, "STATION");
    const body = Body.parse(await request.json());
    const client = await setCreditHold({ tenantId: actor.tenantId, clientId: id, hold: body.hold, reason: body.reason });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: body.hold ? "client.credit_hold" : "client.credit_release", targetType: "Client", targetId: id,
      after: { creditHoldReason: client.creditHoldReason }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return ok({ client });
  } catch (e) {
    return handleError(e);
  }
}
