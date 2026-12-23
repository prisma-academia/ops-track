import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { hasPermission } from "@/lib/auth/permissions";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { cancelFill, dispenseApprovedFill } from "@/lib/commercial/fill-approval";

const Body = z.object({ action: z.enum(["dispense", "cancel"]), reason: z.string().trim().max(500).optional() });

/** COM-002: pump a fill the client approved, or cancel one that hasn't been pumped. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor();
    const allowed = hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key) || hasPermission(actor, PERMISSIONS.MOBILE_TENANT_SHIFTS_WRITE.key) || hasPermission(actor, PERMISSIONS.MOBILE_TENANT_REPORTS_WRITE.key);
    if (!allowed) throw new DomainError(403, "forbidden", "You are not allowed to dispense on client accounts.");
    const body = Body.parse(await request.json());
    const result = body.action === "dispense"
      ? await dispenseApprovedFill({ tenantId: actor.tenantId, orderId: id, actorId: actor.userId })
      : await cancelFill({ tenantId: actor.tenantId, orderId: id, actorId: actor.userId, reason: body.reason });
    const meta = requestMeta(request);
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: `client.fuel_order.${body.action}`, targetType: "ClientFuelOrder", targetId: id, after: { status: result.status, reason: body.reason ?? null }, ip: meta.ip, userAgent: meta.userAgent });
    return ok(result);
  } catch (e) {
    return handleError(e);
  }
}
