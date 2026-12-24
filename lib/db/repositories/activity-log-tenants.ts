import { prisma } from "@/lib/db/client";

/**
 * Q13 (CON-012 / TEN-004): ActivityLog.tenantId is a plain column with no
 * foreign key, so audit rows keep the workspace id after a workspace is
 * deleted. Screens that used to `include: { tenant }` attach the name here:
 * a live workspace shows its name, a deleted one the name kept on its
 * TenantDeletion record, marked "(deleted)".
 *
 *   const rows = await prisma.activityLog.findMany({ ... }).then(withTenantNames);
 */
export type WithTenantName<T> = T & { tenant: { name: string } | null };

export async function tenantNamesById(ids: ReadonlyArray<string | null | undefined>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (!wanted.length) return new Map();
  const live = await prisma.tenant.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } });
  const names = new Map(live.map((t) => [t.id, t.name]));
  const gone = wanted.filter((id) => !names.has(id));
  if (gone.length) {
    const deleted = await prisma.tenantDeletion.findMany({ where: { tenantId: { in: gone } }, select: { tenantId: true, slug: true, summary: true } });
    for (const d of deleted) {
      const kept = (d.summary as { name?: unknown } | null)?.name;
      names.set(d.tenantId, `${typeof kept === "string" && kept ? kept : d.slug} (deleted)`);
    }
  }
  return names;
}

export async function withTenantNames<T extends { tenantId: string | null }>(rows: T[]): Promise<Array<WithTenantName<T>>> {
  const names = await tenantNamesById(rows.map((r) => r.tenantId));
  return rows.map((r) => {
    const name = r.tenantId ? names.get(r.tenantId) : undefined;
    return { ...r, tenant: name ? { name } : null };
  });
}
