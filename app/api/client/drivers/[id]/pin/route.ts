import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireClientActor } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { setDriverPin } from "@/lib/commercial/fuel-authorisation";

const Body = z.object({ pin: z.string() });

/** COM-002: set or change a driver's pump PIN. Once set, the driver must give it to fuel. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireClientActor();
    const driver = await prisma.clientDriver.findFirst({ where: { id, clientId: actor.clientId, tenantId: actor.tenantId, isActive: true }, select: { id: true } });
    if (!driver) throw new DomainError(404, "not_found", "Driver not found.");
    await setDriverPin(driver.id, Body.parse(await request.json()).pin);
    const meta = requestMeta(request);
    await audit({ actorType: "CLIENT", actorId: actor.clientId, tenantId: actor.tenantId, action: "client.driver_pin_set", targetType: "ClientDriver", targetId: id, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ success: true });
  } catch (e) {
    return handleError(e);
  }
}
