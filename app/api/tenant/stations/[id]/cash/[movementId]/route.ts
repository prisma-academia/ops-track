import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { decideCash } from "@/lib/station/cash";

const Body = z.object({ action: z.enum(["confirm", "dispute", "void"]), note: z.string().trim().max(500).optional().nullable() });

/** STN-008: confirm or dispute a lodgement against the bank, or void a wrong entry. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string; movementId: string }> }) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
    const { movementId } = await params;
    const body = Body.parse(await request.json());
    const m = await decideCash(actor, movementId, body.action, body.note);
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: `cash.${body.action}`,
      tenantId: actor.tenantId,
      targetType: "CashMovement",
      targetId: m.id,
      after: { status: m.status, note: body.note ?? null } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(m);
  } catch (e) {
    return handleError(e);
  }
}
