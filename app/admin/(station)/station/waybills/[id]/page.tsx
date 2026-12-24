import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { WaybillDetailsManager } from "./waybill-details-manager";
import { resolveWaybillTransportInfo } from "@/lib/waybill-transport";
import { DocumentActions } from "@/components/documents/document-actions";

export default async function WaybillDetailsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_WAYBILLS_READ.key);
  const { id } = await params;

  const waybill = await prisma.waybill.findUnique({
    where: { id },
    include: {
      recordedBy: true,
      allocations: {
        include: {
          station: true,
          delivery: {
            include: {
              transport: {
                include: {
                  transporter: true,
                  truck: true,
                  driver: true,
                },
              },
            },
          },
        },
        orderBy: {
          station: { name: "asc" },
        },
      },
      dippings: {
        include: {
          tank: {
            include: {
              station: true,
            },
          },
          recordedBy: true,
        },
        orderBy: {
          createdAt: "asc",
        },
      },
    },
  });

  if (!waybill || waybill.tenantId !== actor.tenantId) {
    return notFound();
  }

  const stationIds = waybill.allocations.map((a) => a.stationId);
  const compatibleTanks = await prisma.tank.findMany({
    where: {
      tenantId: actor.tenantId,
      stationId: { in: stationIds },
      productType: waybill.productType,
    },
    select: {
      id: true,
      name: true,
      stationId: true,
      capacity: true,
      currentLiters: true,
      productType: true,
    },
    orderBy: { name: "asc" },
  });

  const canEditDippings =
    actor.permissions.has(PERMISSIONS.TENANT_WAYBILL_DIPPINGS_WRITE.key) ||
    actor.permissions.has(PERMISSIONS.TENANT_WAYBILLS_WRITE.key);

  const serializedAllocations = waybill.allocations.map((a) => ({
    id: a.id,
    waybillId: a.waybillId,
    stationId: a.stationId,
    status: a.status,
    truckNumberVerified: a.truckNumberVerified,
    driverVerified: a.driverVerified,
    waybillVerified: a.waybillVerified,
    sealIntact: a.sealIntact,
    sealNumbers: a.sealNumbers,
    arrivalNotes: a.arrivalNotes,
    arrivalPhotoCount: a.arrivalPhotoKeys.length,
    arrivalPictures: Array.isArray(a.arrivalPictures) ? (a.arrivalPictures as string[]) : [],
    litersToDispense: Number(a.litersToDispense),
    litersReceived: a.litersReceived != null ? Number(a.litersReceived) : null,
    matchStatus: a.matchStatus ?? null,
    match: a.matchSnapshot ? (() => {
      const m = a.matchSnapshot as { shortage?: number; allowance?: number; chargeable?: number; attribution?: string; reasons?: string[]; transporter?: string | null; supplier?: string | null; temperature?: { corrected?: boolean; observedLitres?: number; litres15?: number } };
      // Q24: older snapshots have no temperature block (judged as dipped).
      const t = m.temperature;
      return { shortage: m.shortage ?? 0, allowance: m.allowance ?? 0, chargeable: m.chargeable ?? 0, attribution: m.attribution ?? "NONE", reasons: m.reasons ?? [], party: m.attribution === "TRANSPORTER" ? (m.transporter ?? null) : m.attribution === "SUPPLIER" ? (m.supplier ?? null) : null, temperature: t ? { corrected: !!t.corrected, observedLitres: t.observedLitres ?? 0, litres15: t.litres15 ?? 0 } : null };
    })() : null,
    costPerLiter: Number(a.costPerLiter),
    transportationCost: Number(a.transportationCost),
    arrivalTime: a.arrivalTime ? a.arrivalTime.toISOString() : null,
    deliveredAt: a.deliveredAt ? a.deliveredAt.toISOString() : null,
    gpsLatitude: a.gpsLatitude ? Number(a.gpsLatitude) : null,
    gpsLongitude: a.gpsLongitude ? Number(a.gpsLongitude) : null,
    createdAt: a.createdAt.toISOString(),
    updatedAt: a.updatedAt.toISOString(),
    productType: waybill.productType,
    station: {
      id: a.station.id,
      name: a.station.name,
      code: a.station.code,
      latitude: a.station.latitude ? Number(a.station.latitude) : null,
      longitude: a.station.longitude ? Number(a.station.longitude) : null,
      altitude: a.station.altitude ? Number(a.station.altitude) : null,
      createdAt: a.station.createdAt.toISOString(),
      updatedAt: a.station.updatedAt.toISOString(),
    },
  }));

  const serializedDippings = waybill.dippings.map((dip) => ({
    id: dip.id,
    waybillId: dip.waybillId,
    waybillAllocationId: dip.waybillAllocationId,
    tankId: dip.tankId,
    beforeLiters: Number(dip.beforeLiters),
    afterLiters: dip.afterLiters != null ? Number(dip.afterLiters) : null,
    createdAt: dip.createdAt.toISOString(),
    tank: {
      id: dip.tank.id,
      name: dip.tank.name,
      stationId: dip.tank.stationId,
      capacity: Number(dip.tank.capacity),
      currentLiters: Number(dip.tank.currentLiters),
      productType: dip.tank.productType,
      station: {
        id: dip.tank.station.id,
        name: dip.tank.station.name,
      },
    },
    recordedBy: dip.recordedBy
      ? {
          firstName: dip.recordedBy.firstName,
          lastName: dip.recordedBy.lastName,
        }
      : null,
  }));

  const serializedCompatibleTanks = compatibleTanks.map((t) => ({
    id: t.id,
    name: t.name,
    stationId: t.stationId,
    capacity: Number(t.capacity),
    currentLiters: Number(t.currentLiters),
    productType: t.productType,
  }));

  const transport = waybill.allocations.find((a) => a.delivery?.transport)?.delivery?.transport;
  const tInfo = resolveWaybillTransportInfo(transport, waybill);

  const serializedWaybill = {
    id: waybill.id,
    number: waybill.number,
    productType: waybill.productType,
    litersLoaded: Number(waybill.litersLoaded),
    truckPlate: tInfo.truckPlate,
    driverName: tInfo.driverName,
    driverPhone: waybill.driverPhone,
    supplier: waybill.supplier,
    depot: waybill.depot,
    transportCompany: tInfo.transportCompany,
    pictures: Array.isArray(waybill.pictures) ? (waybill.pictures as string[]) : [],
    dispatchedAt: waybill.dispatchedAt.toISOString(),
    deliveryDatetime: waybill.deliveryDatetime ? waybill.deliveryDatetime.toISOString() : null,
    recordedBy: waybill.recordedBy
      ? {
          firstName: waybill.recordedBy.firstName,
          lastName: waybill.recordedBy.lastName,
        }
      : null,
    allocations: serializedAllocations,
    dippings: serializedDippings,
    isOneTime: tInfo.isOneTime,
    oneTimeTransporterName: tInfo.oneTimeTransporterName,
    oneTimeTruckPlate: tInfo.oneTimeTruckPlate,
    oneTimeDriverName: tInfo.oneTimeDriverName,
  };

  return (
    <div className="flex flex-col gap-4">
      {/* UX-010: the waybill as a server PDF with a QR verification code, and share links. */}
      <div className="flex justify-end">
        <DocumentActions kind="waybill" id={waybill.id} label="Waybill PDF" />
      </div>
      <WaybillDetailsManager
        waybill={serializedWaybill}
        compatibleTanks={serializedCompatibleTanks}
        canEditDippings={canEditDippings}
      />
    </div>
  );
}
