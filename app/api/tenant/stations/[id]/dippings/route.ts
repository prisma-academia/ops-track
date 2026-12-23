import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { idempotent } from "@/lib/api/idempotency";
import { RecordDipInput, recordDip } from "@/lib/station/dips";

async function postHandler(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    await requireCsrf(request);
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_DIPPINGS_WRITE.key, "STATION");
    const body = RecordDipInput.parse(await request.json());
    const meta = requestMeta(request);

    // ARCH-009: the same service runs for offline sync (dip.record).
    const { dipping, auditAfter } = await recordDip(actor, stationId, body);

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "tank_dipping.record",
      tenantId: actor.tenantId,
      targetType: "TankDipping",
      targetId: dipping.id,
      after: auditAfter as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok({ dipping });
  } catch (e) {
    return handleError(e);
  }
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id: stationId } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_DIPPINGS_READ.key, "STATION");

    const url = new URL(request.url);
    const useOffset = url.searchParams.has("page");
    const { page, take, skip } = parseOffsetPagination(url.searchParams);

    const station = await prisma.station.findUnique({
      where: { id: stationId },
      include: { tanks: true },
    });

    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    const tankIds = station.tanks.map((t) => t.id);

    if (tankIds.length === 0) {
      if (useOffset) {
        return ok([], buildOffsetPageMeta(0, page, take));
      }
      return ok({ dippings: [], waybillDippings: [] });
    }

    if (useOffset) {
      const [tankDips, waybillDips, sessions] = await Promise.all([
        prisma.tankDipping.findMany({
          where: { tankId: { in: tankIds }, tenantId: actor.tenantId },
        }),
        prisma.waybillDipping.findMany({
          where: { tankId: { in: tankIds }, tenantId: actor.tenantId },
        }),
        prisma.dippingSession.findMany({
          where: { tankId: { in: tankIds }, tenantId: actor.tenantId },
          include: { 
            closings: {
              orderBy: { recordedAt: "asc" },
            }, 
            tank: true 
          },
        })
      ]);

      const sessionDips: any[] = [];
      sessions.forEach((s) => {
        let prevLiters = Number(s.openingLiters);
        let prevPrice = Number(s.pricePerLiter);

        s.closings.forEach((c, idx) => {
          const closingLit = Number(c.closingLiters);
          const litersSold = Math.max(0, prevLiters - closingLit);
          const appliedPrice = Number(c.appliedPrice ?? prevPrice);
          const revenue = litersSold * appliedPrice;

          sessionDips.push({
            id: c.id,
            sessionId: s.id,
            tankId: s.tankId,
            dippingType: "SESSION_CLOSING",
            reason: c.reason,
            recordedAt: c.recordedAt,
            openedAt: s.openedAt,
            openingLiters: prevLiters,
            closingLiters: closingLit,
            pricePerLiter: appliedPrice,
            newPricePerLiter: c.newPricePerLiter ? Number(c.newPricePerLiter) : null,
            litersSold,
            revenue,
            closingIndex: idx + 1,
            tank: s.tank,
          });

          // Next interval's opening dip is this closing dip level, and price updates if newPricePerLiter is set
          prevLiters = closingLit;
          if (c.newPricePerLiter) {
            prevPrice = Number(c.newPricePerLiter);
          }
        });

        // If session is still OPEN (no closing or active interval ongoing)
        if (s.status === "OPEN" && s.closings.length === 0) {
          sessionDips.push({
            id: s.id,
            sessionId: s.id,
            tankId: s.tankId,
            dippingType: "SESSION_OPEN",
            reason: "OPENING_DIP",
            recordedAt: s.openedAt,
            openedAt: s.openedAt,
            openingLiters: prevLiters,
            closingLiters: null,
            pricePerLiter: prevPrice,
            newPricePerLiter: null,
            litersSold: null,
            revenue: null,
            closingIndex: 0,
            tank: s.tank,
          });
        }
      });

      const allDippings = [
        ...sessionDips,
        ...tankDips.map(d => ({
          id: d.id,
          tankId: d.tankId,
          dippingLiters: Number(d.dippingLiters),
          dippingType: d.dippingType || (d.reason === 'OPENING_DIP' ? 'OPENING' : d.reason === 'CLOSING_DIP' ? 'CLOSING' : null),
          reason: d.reason,
          recordedAt: d.recordedAt,
          type: 'routine' as const
        })),
        ...waybillDips.map(d => ({
          id: d.id,
          tankId: d.tankId,
          dippingLiters: Number(d.afterLiters ?? 0) - Number(d.beforeLiters ?? 0),
          reason: 'WAYBILL DISCHARGE',
          recordedAt: d.createdAt,
          type: 'waybill' as const
        }))
      ].sort((a, b) => new Date(b.recordedAt).getTime() - new Date(a.recordedAt).getTime());

      const totalCount = allDippings.length;
      const mappedRows = allDippings.slice(skip, skip + take).map(row => {
        const tank = station.tanks.find(t => t.id === row.tankId);
        return {
          ...row,
          tank_name: tank?.name,
          product_type: tank?.productType
        };
      });

      return ok(mappedRows, buildOffsetPageMeta(totalCount, page, take));
    } else {
      // Fetch routine tank dippings
      const dippings = await prisma.tankDipping.findMany({
        where: {
          tankId: { in: tankIds },
          tenantId: actor.tenantId,
        },
        include: {
          tank: true,
        },
        orderBy: { recordedAt: "desc" },
      });

      // Fetch new sessions
      const sessions = await prisma.dippingSession.findMany({
        where: { tankId: { in: tankIds }, tenantId: actor.tenantId },
        include: { closings: true, tank: true },
        orderBy: { openedAt: "desc" }
      });

      const mappedSessionDips = sessions.flatMap(s => {
        const records = [];
        records.push({
          id: s.id,
          tankId: s.tankId,
          dippingLiters: Number(s.openingLiters),
          dippingType: 'OPENING',
          reason: 'OPENING_DIP',
          recordedAt: s.openedAt,
          type: 'routine',
          tank: s.tank
        });
        s.closings.forEach(c => {
          records.push({
            id: c.id,
            tankId: s.tankId,
            dippingLiters: Number(c.closingLiters),
            dippingType: 'CLOSING',
            reason: c.reason,
            recordedAt: c.recordedAt,
            type: 'routine',
            tank: s.tank
          });
        });
        return records;
      });

      const allRoutineDippings = [
        ...dippings,
        ...mappedSessionDips
      ].sort((a, b) => b.recordedAt.getTime() - a.recordedAt.getTime());
  
      // Fetch waybill dippings
      const waybillDippings = await prisma.waybillDipping.findMany({
        where: {
          tankId: { in: tankIds },
          tenantId: actor.tenantId,
        },
        include: {
          tank: true,
          waybill: true,
        },
        orderBy: { createdAt: "desc" },
      });

      // Map waybillDippings to expose waybillAllocationId alongside waybillId
      const mappedWaybillDippings = waybillDippings.map((d) => ({
        ...d,
        waybillAllocationId: d.waybillAllocationId,
      }));
  
      return ok({ dippings: allRoutineDippings, waybillDippings: mappedWaybillDippings });
    }
  } catch (e) {
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
