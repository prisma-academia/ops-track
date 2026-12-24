import { z } from "zod";
import { prisma } from "@/lib/db/client";

/**
 * TEN-003: a tenant's operating policy. Saved as dated, append-only versions
 * so past days are always judged by the rules that applied then. Missing
 * fields fall back to the defaults, so older versions keep working when new
 * fields are added.
 */
const pct = z.number().min(0).max(10);
const perProduct = z.object({ PMS: pct, AGO: pct, DPK: pct, LPG: pct });

export const PolicySchema = z.object({
  currency: z.enum(["NGN"]),
  timezone: z.string().refine((tz) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, "Unknown time zone."),
  measurementMode: z.enum(["DIP", "HYBRID", "METER"]),
  /** STN-010: stations that measure differently from the business setting (station id → mode). Changed only through the measurement-mode step check. */
  stationModes: z.record(z.string(), z.enum(["DIP", "HYBRID", "METER"])).default({}),
  tolerances: z.object({
    /** Transit loss allowed before a shortage is charged, % of litres loaded. */
    transitLossPct: perProduct,
    /** Book vs dip variance allowed per tank per day, %. */
    stockVariancePct: perProduct,
    /** Cash short (₦) tolerated per shift before it becomes an exception. */
    cashShort: z.number().min(0).max(1_000_000),
  }),
  approvals: z.object({
    /** FIN-004: expenses at or above this amount (₦) need the owner's approval (0 = no limit). */
    expenseAmount: z.number().min(0).max(1_000_000_000),
    /** ID-002: may the owner approve items they recorded themselves? (true suits one-person businesses.) */
    ownerMaySelfApprove: z.boolean(),
    /** Q12 (FLT-010): driver cash settlements and write-offs above this amount (₦) need a second person (0 = never). */
    driverCashAmount: z.number().min(0).max(1_000_000_000),
  }),
  documents: z.object({
    /** FLT-007 / D-43: expired licence, insurance or road-worthiness stops dispatch. */
    blockDispatchOnExpired: z.boolean(),
  }),
  pricing: z.object({
    /** PRC-001: a price admin's change within this % of the current price applies at once; beyond it needs a second person. */
    autoApprovePct: z.number().min(0).max(100),
    /** PRC-001: how far back (hours) a non-owner may date a price change. */
    backdateHours: z.number().min(0).max(72),
  }),
  cash: z.object({
    /** STN-008: a lodgement not confirmed against the bank within this many days raises an exception. */
    lodgementConfirmDays: z.number().int().min(1).max(30),
  }),
  stationDay: z.object({
    /** STN-001: approved days lock automatically this many days after their date (0 = never). */
    lockAfterDays: z.number().int().min(0).max(90),
    /** STN-001 / D-46: an owner may approve a day they submitted themselves (small stations). */
    ownerMaySelfApprove: z.boolean(),
  }),
  /**
   * Q2 / R2-1 (FIN-002/FIN-011): when an invoice is written off, also take
   * its VAT share off VAT output (bad-debt VAT relief). Off until the
   * accountant confirms the treatment; when off, the VAT share is absorbed in
   * bad debts 6100 and stays owed to NRS. Credit notes always reverse VAT
   * output (R2-1), whatever this says. Policies stored before R2-1 carry the
   * old key `reverseVatOnCredit`; `resolvePolicy` reads it as this one.
   * Q2 (FIN-002/FIN-011): when an invoice is written off, also take its VAT
   * share off VAT output (bad-debt VAT relief). Off until the accountant
   * confirms the treatment; when off, the VAT share is absorbed in bad debts
   * 6100 and stays owed to NRS. R2-1 (owner decision 2026-12-24): credit
   * notes always reverse VAT output, whatever this switch says; despite its
   * name it now covers write-offs only.
   */
  invoicing: z.object({ reverseVatOnWriteOff: z.boolean() }).default({ reverseVatOnWriteOff: false }),
  /** Q8 (COM-002): client fuel-fill voids; COM-005: offline allowance lifetime. */
  fills: z.object({
    /** A non-owner's void above this amount (₦) needs a second person (0 = never). */
    voidSecondPersonAmount: z.number().min(0).max(1_000_000_000),
    /** COM-005: how long a prepaid client's offline allowance stays valid on a station device (hours). */
    offlineAllowanceHours: z.number().int().min(1).max(24).default(6),
  }).default({ voidSecondPersonAmount: 200_000, offlineAllowanceHours: 6 }),
  /**
   * Q27 (STN-011): pump litre tests and calibration. The defaults are the values
   * built in (±0.5%, 30 days, 365 days); each business confirms them against the
   * current NMDPRA / Weights and Measures rules for its stations.
   */
  litreTests: z.object({
    /** A deviation beyond ± this % fails the test. */
    tolerancePct: z.number().min(0.05).max(5),
    /** The next litre test is due this many days after one. */
    testIntervalDays: z.number().int().min(1).max(365),
    /** The next calibration is due this many days after one. */
    calibrationIntervalDays: z.number().int().min(1).max(1825),
  }).default({ tolerancePct: 0.5, testIntervalDays: 30, calibrationIntervalDays: 365 }),
});
export type TenantPolicyDoc = z.infer<typeof PolicySchema>;

export const DEFAULT_POLICY: TenantPolicyDoc = {
  currency: "NGN",
  timezone: "Africa/Lagos",
  measurementMode: "DIP",
  stationModes: {},
  tolerances: {
    transitLossPct: { PMS: 0.3, AGO: 0.3, DPK: 0.3, LPG: 0.5 },
    stockVariancePct: { PMS: 0.5, AGO: 0.5, DPK: 0.5, LPG: 1 },
    cashShort: 1000,
  },
  approvals: { expenseAmount: 100_000, ownerMaySelfApprove: true, driverCashAmount: 100_000 },
  documents: { blockDispatchOnExpired: true },
  pricing: { autoApprovePct: 10, backdateHours: 2 },
  cash: { lodgementConfirmDays: 3 },
  stationDay: { lockAfterDays: 7, ownerMaySelfApprove: true },
  invoicing: { reverseVatOnWriteOff: false },
  fills: { voidSecondPersonAmount: 200_000, offlineAllowanceHours: 6 },
  litreTests: { tolerancePct: 0.5, testIntervalDays: 30, calibrationIntervalDays: 365 },
};

type Plain = Record<string, unknown>;
const isObj = (v: unknown): v is Plain => !!v && typeof v === "object" && !Array.isArray(v);
function merge(base: Plain, over: unknown): Plain {
  if (!isObj(over)) return base;
  const out: Plain = { ...base };
  for (const [k, v] of Object.entries(base)) {
    if (!(k in over)) continue;
    // An empty default (a map such as stationModes) takes the stored value whole.
    out[k] = isObj(v) && Object.keys(v).length ? merge(v, over[k]) : over[k];
  }
  return out;
}

/**
 * R2-1: keys renamed after policies were stored. `invoicing.reverseVatOnCredit`
 * (write-offs and credit notes) became `invoicing.reverseVatOnWriteOff`
 * (write-offs only); a stored policy with only the old key keeps its value.
 */
function legacyKeys(stored: unknown): unknown {
  if (!isObj(stored) || !isObj(stored.invoicing)) return stored;
  const inv = stored.invoicing;
  if ("reverseVatOnWriteOff" in inv || !("reverseVatOnCredit" in inv)) return stored;
  return { ...stored, invoicing: { ...inv, reverseVatOnWriteOff: inv.reverseVatOnCredit } };
}

/** Stored JSON → a complete, valid policy; anything invalid falls back to the default value for that field. */
export function resolvePolicy(stored: unknown): TenantPolicyDoc {
  const merged = merge(DEFAULT_POLICY as unknown as Plain, legacyKeys(stored));
  const parsed = PolicySchema.safeParse(merged);
  if (parsed.success) return parsed.data;
  // Drop the offending top-level fields one at a time.
  const fixed: Plain = { ...merged };
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as keyof TenantPolicyDoc;
    if (key) fixed[key] = DEFAULT_POLICY[key];
  }
  return PolicySchema.parse(fixed);
}

type Db = Pick<typeof prisma, "tenantPolicy">;

/** The policy in effect for a tenant at a moment (default: now). Call in tenant or platform context. */
export async function getTenantPolicy(tenantId: string, at: Date = new Date(), db: Db = prisma): Promise<TenantPolicyDoc & { version: number }> {
  const row = await db.tenantPolicy.findFirst({
    where: { tenantId, effectiveFrom: { lte: at } },
    orderBy: [{ effectiveFrom: "desc" }, { version: "desc" }],
    select: { policy: true, version: true },
  });
  return { ...resolvePolicy(row?.policy), version: row?.version ?? 0 };
}

/** Append a new version; retried once if two saves race for the same version number. */
export async function saveTenantPolicy(input: { tenantId: string; policy: TenantPolicyDoc; createdById: string | null; note?: string | null; effectiveFrom?: Date }) {
  for (let attempt = 0; ; attempt++) {
    const last = await prisma.tenantPolicy.findFirst({ where: { tenantId: input.tenantId }, orderBy: { version: "desc" }, select: { version: true } });
    try {
      return await prisma.tenantPolicy.create({
        data: {
          tenantId: input.tenantId,
          version: (last?.version ?? 0) + 1,
          policy: input.policy,
          note: input.note ?? null,
          createdById: input.createdById,
          ...(input.effectiveFrom ? { effectiveFrom: input.effectiveFrom } : {}),
        },
      });
    } catch (err) {
      if (attempt === 0 && (err as { code?: string }).code === "P2002") continue;
      throw err;
    }
  }
}

/** Shortage within the product's transit-loss tolerance (% of litres loaded). */
export function withinTransitTolerance(policy: TenantPolicyDoc, product: keyof TenantPolicyDoc["tolerances"]["transitLossPct"] | null | undefined, loaded: number, shortage: number) {
  if (!product || loaded <= 0) return { allowedLitres: 0, within: shortage <= 0 };
  const allowedLitres = Math.round(loaded * policy.tolerances.transitLossPct[product]) / 100;
  return { allowedLitres, within: shortage <= allowedLitres };
}

/** STN-010: the measurement mode a station runs in (its own setting, else the business's). */
export function modeFor(policy: Pick<TenantPolicyDoc, "measurementMode" | "stationModes">, stationId: string): TenantPolicyDoc["measurementMode"] {
  return policy.stationModes?.[stationId] ?? policy.measurementMode;
}
