import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { dipVolumes, parseStrappingCsv, type StrappingPoint } from "./strapping";

/** STN-002: the tank, checked to belong to the station and tenant. */
export async function tankOf(tenantId: string, stationId: string, tankId: string) {
  const tank = await prisma.tank.findFirst({ where: { id: tankId, stationId, tenantId }, select: { id: true, name: true, productType: true, capacity: true } });
  if (!tank) throw new DomainError(404, "not_found", "Tank not found.");
  return tank;
}

export async function latestChart(tenantId: string, tankId: string) {
  return prisma.tankStrappingChart.findFirst({ where: { tenantId, tankId }, orderBy: { version: "desc" } });
}

/** Upload a new version of the tank's chart. The top of the chart may not exceed the tank's capacity by more than 5 %. */
export async function uploadChart(input: { tenantId: string; stationId: string; tankId: string; csv: string; sourceName?: string | null; userId: string }) {
  const tank = await tankOf(input.tenantId, input.stationId, input.tankId);
  const points = parseStrappingCsv(input.csv);
  const [maxCm, maxLiters] = points[points.length - 1];
  if (maxLiters > Number(tank.capacity) * 1.05) {
    throw new DomainError(400, "validation_error", `The chart tops out at ${maxLiters.toLocaleString("en-NG")} L, more than tank "${tank.name}" holds (${Number(tank.capacity).toLocaleString("en-NG")} L). Check the tank or the chart.`);
  }
  const last = await latestChart(input.tenantId, input.tankId);
  return prisma.tankStrappingChart.create({
    data: { tenantId: input.tenantId, tankId: tank.id, version: (last?.version ?? 0) + 1, points, maxCm, maxLiters, sourceName: input.sourceName ?? null, createdById: input.userId },
    select: { id: true, version: true, maxCm: true, maxLiters: true, sourceName: true, createdAt: true },
  });
}

/** A dip in cm → litres with the tank's latest chart. */
export async function volumesFromDip(input: { tenantId: string; tankId: string; product: string; dipCm: number; waterCm?: number | null; temperatureC?: number | null }) {
  const chart = await latestChart(input.tenantId, input.tankId);
  if (!chart) throw new DomainError(409, "no_strapping_chart", "This tank has no strapping chart yet. Upload one, or enter the dip in litres.");
  return { chartId: chart.id, chartVersion: chart.version, ...dipVolumes({ points: chart.points as unknown as StrappingPoint[], product: input.product, dipCm: input.dipCm, waterCm: input.waterCm, temperatureC: input.temperatureC }) };
}

/**
 * STN-002: the litres for a dip entered either way: litres as read, or cm
 * (with optional water dip and temperature) through the tank's latest chart.
 * Returns what to store on the reading.
 */
export async function litresFromEntry(input: { tenantId: string; tankId: string; product: string; liters?: number; dipCm?: number; waterCm?: number; temperatureC?: number }) {
  if (input.dipCm === undefined) {
    if (input.liters === undefined) throw new DomainError(400, "validation_error", "Enter the dip in litres or in centimetres.");
    return { liters: input.liters, measured: null };
  }
  const v = await volumesFromDip({ tenantId: input.tenantId, tankId: input.tankId, product: input.product, dipCm: input.dipCm, waterCm: input.waterCm, temperatureC: input.temperatureC });
  return {
    liters: v.netLiters,
    measured: { dipCm: input.dipCm, waterCm: input.waterCm ?? null, temperatureC: input.temperatureC ?? null, waterLiters: v.waterLiters, liters15: v.liters15, chartId: v.chartId, chartVersion: v.chartVersion, grossLiters: v.grossLiters },
  };
}
