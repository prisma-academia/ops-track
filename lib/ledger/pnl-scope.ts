import { prisma } from "@/lib/db/client";

/**
 * FIN-006: the stations a P&L view may cover. With an active organisation,
 * its stations; otherwise undefined (the whole workspace). `onlyId` checks
 * that one station belongs to the workspace.
 */
export async function orgStationIds(tenantId: string, orgId: string | null | undefined, onlyId?: string): Promise<string[] | undefined> {
  if (!orgId && !onlyId) return undefined;
  const rows = await prisma.station.findMany({ where: { tenantId, ...(orgId ? { organizationId: orgId } : {}), ...(onlyId ? { id: onlyId } : {}) }, select: { id: true } });
  return rows.map((s) => s.id);
}
