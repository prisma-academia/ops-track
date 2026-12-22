import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { priceChangeState } from "@/lib/pricing/price-service";

/** PRC-001: price changes, waiting ones first, then the latest decisions. */
export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_PRICES_READ.key);
    const url = new URL(request.url);
    const stationId = url.searchParams.get("stationId") ?? undefined;
    const where = { tenantId: actor.tenantId, ...(stationId ? { stationId } : {}) };
    const select = {
      id: true,
      stationId: true,
      productType: true,
      pricePerLiter: true,
      previousPrice: true,
      deviationPct: true,
      effectiveFrom: true,
      status: true,
      source: true,
      reason: true,
      decisionNote: true,
      createdAt: true,
      decidedAt: true,
      proposedById: true,
      station: { select: { name: true } },
      proposedBy: { select: { firstName: true, lastName: true, email: true } },
      decidedBy: { select: { firstName: true, lastName: true, email: true } },
    } as const;
    const [pending, recent] = await Promise.all([
      prisma.priceChange.findMany({ where: { ...where, status: "PROPOSED" }, orderBy: { createdAt: "asc" }, take: 200, select }),
      prisma.priceChange.findMany({ where: { ...where, status: { not: "PROPOSED" } }, orderBy: { createdAt: "desc" }, take: 50, select }),
    ]);
    // Latest approved effective time per station+product, to tell effective from superseded.
    const latest = new Map<string, Date>();
    const now = new Date();
    for (const r of await prisma.priceControl.groupBy({ by: ["stationId", "productType"], where: { ...where, effectiveFrom: { lte: now } }, _max: { effectiveFrom: true } })) {
      if (r._max.effectiveFrom) latest.set(`${r.stationId}:${r.productType}`, r._max.effectiveFrom);
    }
    const name = (u: { firstName: string | null; lastName: string | null; email: string } | null) => (u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null);
    const shape = (c: (typeof pending)[number]) => ({
      id: c.id,
      station: c.station.name,
      stationId: c.stationId,
      productType: c.productType,
      pricePerLiter: Number(c.pricePerLiter),
      previousPrice: c.previousPrice == null ? null : Number(c.previousPrice),
      deviationPct: c.deviationPct == null ? null : Number(c.deviationPct),
      effectiveFrom: c.effectiveFrom,
      state: priceChangeState(c, latest.get(`${c.stationId}:${c.productType}`) ?? null, now),
      source: c.source,
      reason: c.reason,
      decisionNote: c.decisionNote,
      createdAt: c.createdAt,
      decidedAt: c.decidedAt,
      proposedBy: name(c.proposedBy),
      decidedBy: name(c.decidedBy),
      mine: c.proposedById === actor.userId,
    });
    return ok({ pending: pending.map(shape), recent: recent.map(shape) });
  } catch (e) {
    return handleError(e);
  }
}
