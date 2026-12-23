import { StationDays } from "@/components/station/day/station-days";
import { CashCustody } from "@/components/station/cash/cash-custody";
import { ShiftHandover } from "@/components/station/handover/shift-handover";
import { LitreTests } from "@/components/station/litre-tests/litre-tests";
import { PowerLog } from "@/components/station/generators/power-log";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { reconcileNegativeTanks } from "@/lib/inventory/tank-balance";
import { computeStationLedger } from "@/lib/sales/payments";
import { redirect } from "next/navigation";
import { StationDetailsManager } from "./station-details-manager";

export default async function StationDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_STATIONS_READ.key);
  const canEditTank =
    hasPermission(actor, PERMISSIONS.TENANT_TANKS_WRITE.key) ||
    hasPermission(actor, PERMISSIONS.TENANT_STATIONS_WRITE.key);

  const station = await prisma.station.findUnique({
    where: { id },
    include: {
      staff: {
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      },
      tanks: {
        include: {
          dippingSessions: {
            where: { closings: { some: {} } },
            orderBy: { openedAt: "desc" as const },
            take: 1,
            include: {
              closings: {
                orderBy: { recordedAt: "desc" as const },
                take: 1,
                select: { closingLiters: true, recordedAt: true },
              },
            },
          },
          _count: {
            select: {
              dippings: true,
              waybillDippings: true,
              pumps: true,
              stockMovements: true,
            },
          },
          stockMovements: {
            where: {
              movementType: { not: "OPENING_BALANCE" },
            },
            take: 1,
            select: { id: true },
          },
        },
      },
      pumps: {
        include: {
          nozzles: true,
          tank: true,
        },
      },
      priceControls: {
        orderBy: { effectiveFrom: "desc" },
      },
      tickets: {
        orderBy: { createdAt: "desc" },
        include: {
          raisedBy: { select: { firstName: true, lastName: true, email: true } },
          approvedBy: { select: { firstName: true, lastName: true, email: true } },
        },
      },
    },
  });

  if (!station || station.tenantId !== actor.tenantId) {
    redirect("/admin/station/stations");
  }

  const negativeTankIds = station.tanks
    .filter((tank) => Number(tank.currentLiters) < 0)
    .map((tank) => tank.id);

  if (negativeTankIds.length > 0) {
    await prisma.$transaction((tx) => reconcileNegativeTanks(tx as never, negativeTankIds));
    const repairedTanks = await prisma.tank.findMany({
      where: { stationId: id },
      include: {
        dippingSessions: {
          where: { closings: { some: {} } },
          orderBy: { openedAt: "desc" },
          take: 1,
          include: {
            closings: {
              orderBy: { recordedAt: "desc" },
              take: 1,
              select: { closingLiters: true, recordedAt: true },
            },
          },
        },
        _count: {
          select: {
            dippings: true,
            waybillDippings: true,
            pumps: true,
            stockMovements: true,
          },
        },
        stockMovements: {
          where: {
            movementType: { not: "OPENING_BALANCE" },
          },
          take: 1,
          select: { id: true },
        },
      },
    });
    station.tanks = repairedTanks;
  }

  const [ledgerSummary] = await Promise.all([
    computeStationLedger(id, actor.tenantId),
  ]);

  const serializedStation = JSON.parse(JSON.stringify(station));

  // STN-001: day lifecycle panel for anyone who works with station days.
  const canSeeDays = [PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, PERMISSIONS.TENANT_STATION_DAY_APPROVE.key, PERMISSIONS.TENANT_DIPPINGS_READ.key].some((k) => hasPermission(actor, k));

  return (
    <div className="space-y-6">
      <StationDetailsManager
        station={serializedStation}
        canEditTank={canEditTank}
        initialLedger={ledgerSummary}
      />
      {canSeeDays ? <StationDays stationId={id} canOperate={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)} canReview={hasPermission(actor, PERMISSIONS.TENANT_SHIFTS_WRITE.key)} isOwner={actor.isOwner} /> : null}
      {canSeeDays ? <CashCustody stationId={id} canRecord={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)} canConfirm={hasPermission(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key)} isOwner={actor.isOwner} /> : null}
      {canSeeDays ? <ShiftHandover stationId={id} canHandOver={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)} /> : null}
      <LitreTests stationId={id} canRecord={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)} />
      {/* STN-013: generators and the power log */}
      <PowerLog stationId={id} canOperate={hasPermission(actor, PERMISSIONS.TENANT_STATION_DAY_OPERATE.key)} canManage={hasPermission(actor, PERMISSIONS.TENANT_STATIONS_WRITE.key)} />
    </div>
  );
}
