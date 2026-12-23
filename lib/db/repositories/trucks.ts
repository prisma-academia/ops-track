import type { AssetStatus, Prisma } from "@/lib/generated/prisma/client";
import { pageWindow, type TableState } from "@/lib/ui/table-state";
import type { TenantScope } from "./scope";

/**
 * UX-002: the trucks list for DataTable v2 (server paging, sorting and search
 * from the URL) and its full CSV export, batch by batch.
 */
export const TRUCK_SORTS = ["name", "capacityLiters", "status", "createdAt", "transportCount"] as const;
export type TruckSort = (typeof TRUCK_SORTS)[number];

export type TruckFilter = { status?: AssetStatus | null; q?: string };

const select = {
  id: true,
  name: true,
  plateNumber: true,
  truckType: true,
  capacityLiters: true,
  status: true,
  isActive: true,
  createdAt: true,
  transporter: { select: { id: true, name: true } },
  _count: { select: { transports: true } },
} satisfies Prisma.TruckSelect;

export type TruckListRow = Prisma.TruckGetPayload<{ select: typeof select }>;

const EXPORT_BATCH = 500;

export function trucksRepo(scope: TenantScope) {
  const { db, tenantId } = scope;

  const where = (f: TruckFilter): Prisma.TruckWhereInput => ({
    tenantId,
    ...(f.status ? { status: f.status } : {}),
    ...(f.q
      ? {
          OR: [
            { name: { contains: f.q, mode: "insensitive" as const } },
            { plateNumber: { contains: f.q, mode: "insensitive" as const } },
            { truckNumber: { contains: f.q, mode: "insensitive" as const } },
            { transporter: { name: { contains: f.q, mode: "insensitive" as const } } },
          ],
        }
      : {}),
  });

  const orderBy = (sort: string | null, dir: "asc" | "desc"): Prisma.TruckOrderByWithRelationInput[] => {
    const tie = { id: "asc" as const };
    switch (sort as TruckSort | null) {
      case "name":
        return [{ name: dir }, tie];
      case "capacityLiters":
        return [{ capacityLiters: dir }, tie];
      case "status":
        return [{ status: dir }, tie];
      case "transportCount":
        return [{ transports: { _count: dir } }, tie];
      case "createdAt":
        return [{ createdAt: dir }, tie];
      default:
        return [{ createdAt: "desc" }, tie];
    }
  };

  return {
    async list(state: TableState, filter: Omit<TruckFilter, "q"> = {}) {
      const w = where({ ...filter, q: state.q });
      const [total, rows] = await Promise.all([
        db.truck.count({ where: w }),
        db.truck.findMany({ where: w, orderBy: orderBy(state.sort, state.dir), ...pageWindow(state), select }),
      ]);
      return { total, rows };
    },

    /** Every matching truck in the table's order, fetched in batches as the export is read. */
    async *exportRows(state: Pick<TableState, "sort" | "dir" | "q">, filter: Omit<TruckFilter, "q"> = {}): AsyncGenerator<TruckListRow> {
      const w = where({ ...filter, q: state.q });
      const order = orderBy(state.sort, state.dir);
      for (let skip = 0; ; skip += EXPORT_BATCH) {
        const batch = await db.truck.findMany({ where: w, orderBy: order, skip, take: EXPORT_BATCH, select });
        yield* batch;
        if (batch.length < EXPORT_BATCH) return;
      }
    },
  };
}

export type TrucksRepo = ReturnType<typeof trucksRepo>;
