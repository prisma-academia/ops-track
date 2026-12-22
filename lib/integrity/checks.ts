import { prisma } from "@/lib/db/client";
import { TENANT_REFS, type TenantRef } from "./tenant-refs.generated";

/**
 * DM-011: data-integrity checks (`09` §10). Each check owns one rule and
 * returns what it sees now; the runner records, re-opens and resolves
 * findings. Typed Prisma queries only: raw SQL is refused by the tenant guard.
 *
 * Not here yet: book stock vs Σ stock movements (dippings set tank stock
 * without a movement, so it would be noise until the ledger, DM-003) and
 * AR control vs party sub-ledgers (needs the ledger too).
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

export function defaultChecks(): Check[] {
  return [tankNegativeStock, tankOverCapacity, transportOverDespatched, ...TENANT_REFS.map(crossTenantCheck)];
}
