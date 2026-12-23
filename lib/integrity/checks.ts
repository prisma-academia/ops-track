import { prisma } from "@/lib/db/client";
import { TENANT_REFS, type TenantRef } from "./tenant-refs.generated";

/**
 * DM-011: data-integrity checks (`09` §10). Each check owns one rule and
 * returns what it sees now; the runner records, re-opens and resolves
 * findings. Typed Prisma queries only: raw SQL is refused by the tenant guard.
 *
 * Not here yet: AR control vs party sub-ledgers (needs the ledger, DM-002).
 */

export type Severity = "critical" | "warning";
export type Finding = {
  tenantId: string | null;
  subjectType: string;
  subjectId: string;
  detail?: Record<string, string | number | null>;
};
export type CheckContext = { tenantIds: string[]; now: Date };
export type Check = { rule: string; severity: Severity; run: (ctx: CheckContext) => Promise<Finding[]> };

/** Findings kept per rule per run: enough to act on without flooding the table. */
export const PER_RULE_LIMIT = 50;
const DAY = 86_400_000;

type Delegate = { findMany(args: unknown): Promise<Array<Record<string, unknown>>> };
const delegate = (model: string) => (prisma as unknown as Record<string, Delegate>)[model[0].toLowerCase() + model.slice(1)];

/** A row whose parent belongs to another tenant. Nothing stops this in the database until composite FKs (ARCH-012). */
export function crossTenantCheck(ref: TenantRef): Check {
  return {
    rule: `cross_tenant:${ref.model}.${ref.column}`,
    severity: "critical",
    async run({ tenantIds }) {
      const d = delegate(ref.model);
      const out: Finding[] = [];
      for (const tenantId of tenantIds) {
        // `not` follows SQL: a parent with no tenant (a global template) is not a mismatch.
        const rows = await d.findMany({
          where: { tenantId, [ref.relation]: { is: { tenantId: { not: tenantId } } } },
          select: { id: true, [ref.column]: true },
          take: PER_RULE_LIMIT - out.length,
        });
        for (const r of rows) {
          out.push({ tenantId, subjectType: ref.model, subjectId: String(r.id), detail: { column: ref.column, parentModel: ref.parentModel, parentId: String(r[ref.column]) } });
        }
        if (out.length >= PER_RULE_LIMIT) break;
      }
      return out;
    },
  };
}

const tankSelect = { id: true, tenantId: true, name: true, stationId: true, capacity: true, currentLiters: true } as const;
type TankRow = { id: string; tenantId: string; name: string; stationId: string; capacity: unknown; currentLiters: unknown };
const tankFinding = (t: TankRow): Finding => ({
  tenantId: t.tenantId,
  subjectType: "Tank",
  subjectId: t.id,
  detail: { name: t.name, stationId: t.stationId, capacity: Number(t.capacity), currentLiters: Number(t.currentLiters) },
});

export const tankNegativeStock: Check = {
  rule: "tank_negative_stock",
  severity: "critical",
  run: async () =>
    (await prisma.tank.findMany({ where: { currentLiters: { lt: 0 } }, select: tankSelect, take: PER_RULE_LIMIT })).map(tankFinding),
};

export const tankOverCapacity: Check = {
  rule: "tank_over_capacity",
  severity: "warning",
  run: async () =>
    (
      await prisma.tank.findMany({
        where: { capacity: { gt: 0 }, currentLiters: { gt: prisma.tank.fields.capacity } },
        select: tankSelect,
        take: PER_RULE_LIMIT,
      })
    ).map(tankFinding),
};

/**
 * DM-005: book stock must equal the sum of book-affecting stock movements.
 * Every change to tank.currentLiters goes through the stock ledger, so any
 * drift means something wrote the tank directly. 0.01 L of rounding allowed.
 */
export const tankBookDrift: Check = {
  rule: "tank_book_drift",
  severity: "critical",
  async run() {
    const out: Finding[] = [];
    let cursor: string | undefined;
    while (out.length < PER_RULE_LIMIT) {
      const tanks = await prisma.tank.findMany({ select: tankSelect, orderBy: { id: "asc" }, take: 500, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
      if (!tanks.length) break;
      cursor = tanks[tanks.length - 1].id;
      const sums = await prisma.stockMovement.groupBy({ by: ["tankId"], where: { tankId: { in: tanks.map((t) => t.id) }, affectsBook: true }, _sum: { quantity: true } });
      const book = new Map(sums.map((x) => [x.tankId, Number(x._sum.quantity ?? 0)]));
      for (const t of tanks) {
        const ledger = book.get(t.id) ?? 0;
        if (Math.abs(Number(t.currentLiters) - ledger) > 0.01 && out.length < PER_RULE_LIMIT) {
          const f = tankFinding(t);
          out.push({ ...f, detail: { ...f.detail, ledger } });
        }
      }
      if (tanks.length < 500) break;
    }
    return out;
  },
};

/**
 * A trip that has sent out more than it carried: Σ(despatched − returned) >
 * litersCarried (the rule `lib/fleet/transport-volume.ts` enforces). Looks at
 * trips touched in the last 90 days; 1 L of tolerance for rounding.
 */
export const transportOverDespatched: Check = {
  rule: "transport_over_despatched",
  severity: "warning",
  async run({ now }) {
    const since = new Date(now.getTime() - 90 * DAY);
    const recent = await prisma.delivery.findMany({
      where: { createdAt: { gte: since }, transportId: { not: null } },
      select: { transportId: true },
      distinct: ["transportId"],
    });
    const touched = await prisma.transport.findMany({ where: { updatedAt: { gte: since } }, select: { id: true } });
    const ids = [...new Set([...recent.map((r) => r.transportId as string), ...touched.map((t) => t.id)])];
    const out: Finding[] = [];
    for (let i = 0; i < ids.length && out.length < PER_RULE_LIMIT; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const [trips, sums] = await Promise.all([
        prisma.transport.findMany({ where: { id: { in: chunk } }, select: { id: true, tenantId: true, litersCarried: true } }),
        prisma.delivery.groupBy({ by: ["transportId"], where: { transportId: { in: chunk } }, _sum: { litersDespatched: true, litersReturned: true } }),
      ]);
      const committed = new Map(sums.map((s) => [s.transportId, Number(s._sum.litersDespatched ?? 0) - Number(s._sum.litersReturned ?? 0)]));
      for (const t of trips) {
        const sent = committed.get(t.id) ?? 0;
        if (sent > Number(t.litersCarried) + 1 && out.length < PER_RULE_LIMIT) {
          out.push({ tenantId: t.tenantId, subjectType: "Transport", subjectId: t.id, detail: { litersCarried: Number(t.litersCarried), committed: sent } });
        }
      }
    }
    return out;
  },
};

/**
 * FLT-004 volume invariant on finished trips: loaded = Σ(despatched − returned)
 * + logged loss. A completed trip with litres still unaccounted for (more than
 * 0.5% of the load, at least 50 L) means fuel left the truck with no drop or
 * loss recorded. Looks at trips updated in the last 90 days.
 */
export const tripVolumeUnaccounted: Check = {
  rule: "trip_volume_unaccounted",
  severity: "warning",
  async run({ now }) {
    const since = new Date(now.getTime() - 90 * DAY);
    const trips = await prisma.transport.findMany({
      where: { status: "COMPLETED", updatedAt: { gte: since } },
      select: { id: true, tenantId: true, litersCarried: true },
      orderBy: { id: "asc" },
      take: 5000,
    });
    const out: Finding[] = [];
    for (let i = 0; i < trips.length && out.length < PER_RULE_LIMIT; i += 500) {
      const chunk = trips.slice(i, i + 500);
      const ids = chunk.map((t) => t.id);
      const [drops, losses] = await Promise.all([
        prisma.delivery.groupBy({ by: ["transportId"], where: { transportId: { in: ids } }, _sum: { litersDespatched: true, litersReturned: true } }),
        prisma.transportLossLog.groupBy({ by: ["transportId"], where: { transportId: { in: ids } }, _sum: { lostQuantity: true } }),
      ]);
      const sent = new Map(drops.map((d) => [d.transportId, Number(d._sum.litersDespatched ?? 0) - Number(d._sum.litersReturned ?? 0)]));
      const lost = new Map(losses.map((l) => [l.transportId, Number(l._sum.lostQuantity ?? 0)]));
      for (const t of chunk) {
        const carried = Number(t.litersCarried);
        const unaccounted = carried - (sent.get(t.id) ?? 0) - (lost.get(t.id) ?? 0);
        if (unaccounted > Math.max(50, carried * 0.005) && out.length < PER_RULE_LIMIT) {
          out.push({ tenantId: t.tenantId, subjectType: "Transport", subjectId: t.id, detail: { litersCarried: carried, unaccounted: Math.round(unaccounted * 100) / 100 } });
        }
      }
    }
    return out;
  },
};

/**
 * `covered`: relations the database already guards with a validated
 * composite (tenantId, parentId) FK (ARCH-012). Scanning them finds nothing,
 * so they are left out; their old findings then resolve as a rule no longer run.
 */
export function defaultChecks(covered: (ref: TenantRef) => boolean = () => false): Check[] {
  return [tankNegativeStock, tankOverCapacity, tankBookDrift, transportOverDespatched, tripVolumeUnaccounted, ...TENANT_REFS.filter((r) => !covered(r)).map(crossTenantCheck)];
}
