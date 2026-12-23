import { prisma } from "@/lib/db/client";
import { requireClientActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";

/** COM-002: fills waiting for the client admin, then the latest ones. */
export async function GET() {
  try {
    const actor = await requireClientActor();
    const select = {
      id: true, status: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, createdAt: true, decidedAt: true, dispensedAt: true, decisionNote: true,
      vehicle: { select: { plateNumber: true } }, driver: { select: { fullName: true } }, station: { select: { name: true } },
    } as const;
    const where = { tenantId: actor.tenantId, clientId: actor.clientId };
    const [waiting, recent] = await Promise.all([
      prisma.clientFuelOrder.findMany({ where: { ...where, status: "PENDING_APPROVAL" }, orderBy: { createdAt: "asc" }, select }),
      prisma.clientFuelOrder.findMany({ where: { ...where, status: { not: "PENDING_APPROVAL" } }, orderBy: { createdAt: "desc" }, take: 50, select }),
    ]);
    return ok({ waiting, recent });
  } catch (e) {
    return handleError(e);
  }
}
