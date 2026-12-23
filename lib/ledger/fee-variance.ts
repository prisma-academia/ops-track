import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";
import { fleetLedgerWhere } from "@/lib/finance/fleet-ledger";
import { SETTLEMENT_TRIP_INCLUDE, settleTrip } from "@/lib/fleet/settlement";
import { parseTenantSettings } from "@/lib/tenant/settings";
import { toDbDate, type BusinessDate } from "@/lib/shared/time";
import { money } from "@/lib/shared/money";

/**
 * DM-009 (`09` §8, step 2): before opening balances are struck, every
 * finished trip's transporter fee is recomputed with the one settlement
 * formula (FLT-005) and compared with what is on record: the approved
 * settlement, or on older trips the stored `netTransportFeePaid`, and the
 * payments made. Finance reviews the differences and signs the report off;
 * opening balances can't be posted while there are differences nobody has
 * signed (or the trips changed after the sign-off).
 */

export type VarianceRow = {
  tripId: string;
  transporterId: string | null;
  transporter: string;
  destination: string;
  date: string;
  litres: number;
  /** Recomputed now with the one formula. */
  gross: number;
  deductions: number;
  net: number;
  /** What the record says the net fee is: the approved settlement, else the legacy stored figure. */
  recorded: number | null;
  recordedFrom: "settlement" | "legacy" | null;
  paid: number;
  /** net − recorded (positive: the transporter is owed more than the record says). */
  variance: number;
  /** paid − net, when more was paid than the formula gives. */
  overpaid: number;
};

export type VarianceReport = {
  asOf: string;
  tripsChecked: number;
  rows: VarianceRow[];
  totals: { net: number; recorded: number; paid: number; variance: number; overpaid: number };
  byTransporter: { transporterId: string | null; transporter: string; trips: number; variance: number; overpaid: number }[];
  fingerprint: string;
};

const round = (n: number) => Math.round(n * 100) / 100;
/** Differences under a naira are rounding. */
const TOLERANCE = 1;

/** Pure: compare one trip's recomputed fee with its record and payments. Null when it agrees. */
export function compareTrip(input: { net: number; settlementNet: number | null; legacyNet: number; paid: number }): Pick<VarianceRow, "recorded" | "recordedFrom" | "variance" | "overpaid"> | null {
  const recorded = input.settlementNet ?? (input.legacyNet > 0 ? input.legacyNet : null);
  const recordedFrom = input.settlementNet !== null ? "settlement" : recorded !== null ? "legacy" : null;
  const variance = recorded === null ? 0 : round(input.net - recorded);
  const overpaid = round(Math.max(0, input.paid - Math.max(0, input.net)));
  if (Math.abs(variance) < TOLERANCE && overpaid < TOLERANCE) return null;
  return { recorded, recordedFrom, variance, overpaid };
}

/** Pure: a stable fingerprint of the rows, so a sign-off can be checked against today's figures. */
export function fingerprintRows(rows: Pick<VarianceRow, "tripId" | "net" | "recorded" | "paid">[]): string {
  const text = [...rows].sort((a, b) => a.tripId.localeCompare(b.tripId)).map((r) => `${r.tripId}:${r.net.toFixed(2)}:${r.recorded?.toFixed(2) ?? "-"}:${r.paid.toFixed(2)}`).join("|");
  return createHash("sha256").update(text).digest("hex");
}

/** The variance report for trips started before the end of `asOf`. */
export async function feeVarianceReport(tenantId: string, asOf: BusinessDate): Promise<VarianceReport> {
  const end = new Date(toDbDate(asOf).getTime() + 86_400_000);
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { settingsJson: true } });
  const settings = parseTenantSettings(tenant?.settingsJson);
  const rows: VarianceRow[] = [];
  let checked = 0;
  let cursor: string | undefined;
  for (;;) {
    const trips = await prisma.transport.findMany({
      where: { tenantId, status: { in: ["COMPLETED", "LOSS"] }, createdAt: { lt: end } },
      include: { ...SETTLEMENT_TRIP_INCLUDE, settlement: { select: { id: true, status: true, feeNet: true } }, transporter: { select: { name: true } } },
      orderBy: { id: "asc" },
      take: 200,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (!trips.length) break;
    cursor = trips[trips.length - 1]!.id;
    checked += trips.length;
    const paidRows = await prisma.transaction.groupBy({
      by: ["transportId"],
      where: fleetLedgerWhere({ tenantId, type: "OUTFLOW", category: "TRANSPORT_PAYMENT", transportId: { in: trips.map((t) => t.id) }, createdAt: { lt: end } }),
      _sum: { amount: true },
    });
    const paid = new Map(paidRows.map((p) => [p.transportId, Number(p._sum.amount ?? 0)]));
    for (const trip of trips) {
      const { result } = settleTrip(trip, settings);
      const p = paid.get(trip.id) ?? 0;
      const cmp = compareTrip({
        net: result.feeNet,
        // The settlement formula works in numbers (FLT-005); the stored figures join it here.
        settlementNet: trip.settlement?.status === "APPROVED" ? money(String(trip.settlement.feeNet)).toNumber() : null,
        legacyNet: money(String(trip.netTransportFeePaid)).toNumber(),
        paid: p,
      });
      if (!cmp) continue;
      rows.push({
        tripId: trip.id,
        transporterId: trip.transporterId,
        transporter: trip.transporter?.name ?? trip.oneTimeTransporterName ?? "One-time transporter",
        destination: trip.destination,
        date: (trip.completedAt ?? trip.createdAt).toISOString().slice(0, 10),
        litres: Number(trip.litersCarried),
        gross: result.feeGross,
        deductions: result.deductionsTotal,
        net: result.feeNet,
        paid: round(p),
        ...cmp,
      });
    }
    if (trips.length < 200) break;
  }
  rows.sort((a, b) => Math.abs(b.variance) + b.overpaid - (Math.abs(a.variance) + a.overpaid));
  const sum = (k: "net" | "paid" | "variance" | "overpaid") => round(rows.reduce((s, r) => s + r[k], 0));
  const byT = new Map<string, VarianceReport["byTransporter"][number]>();
  for (const r of rows) {
    const k = r.transporterId ?? `one-time:${r.transporter}`;
    const t = byT.get(k) ?? { transporterId: r.transporterId, transporter: r.transporter, trips: 0, variance: 0, overpaid: 0 };
    t.trips += 1;
    t.variance = round(t.variance + r.variance);
    t.overpaid = round(t.overpaid + r.overpaid);
    byT.set(k, t);
  }
  return {
    asOf,
    tripsChecked: checked,
    rows,
    totals: { net: sum("net"), recorded: round(rows.reduce((s, r) => s + (r.recorded ?? 0), 0)), paid: sum("paid"), variance: sum("variance"), overpaid: sum("overpaid") },
    byTransporter: [...byT.values()].sort((a, b) => Math.abs(b.variance) + b.overpaid - (Math.abs(a.variance) + a.overpaid)),
    fingerprint: fingerprintRows(rows),
  };
}

/** The newest sign-off, and whether it still matches the report at `asOf`. */
export async function feeVarianceStatus(tenantId: string, report: VarianceReport) {
  const latest = await prisma.cutoverSignOff.findFirst({ where: { tenantId, kind: "TRANSPORTER_FEE_VARIANCE" }, orderBy: { signedAt: "desc" } });
  const signer = latest ? await prisma.tenantUser.findUnique({ where: { id: latest.signedById }, select: { firstName: true, lastName: true, email: true } }) : null;
  return {
    required: report.rows.length > 0,
    current: !report.rows.length || latest?.fingerprint === report.fingerprint,
    latest: latest
      ? { id: latest.id, signedAt: latest.signedAt.toISOString(), signedBy: signer ? [signer.firstName, signer.lastName].filter(Boolean).join(" ") || signer.email : null, note: latest.note, asOf: (latest.summary as { asOf?: string } | null)?.asOf ?? null, stale: latest.fingerprint !== report.fingerprint }
      : null,
  };
}

/** Finance signs the report off as it stands (D-67: the owner). */
export async function signFeeVariance(input: { tenantId: string; asOf: BusinessDate; userId: string; note?: string | null; fingerprint: string }) {
  const report = await feeVarianceReport(input.tenantId, input.asOf);
  if (report.fingerprint !== input.fingerprint) throw new DomainError(409, "variance_report_changed", "The trips changed since you opened the report. Reload it and check again before signing.");
  const summary = { asOf: input.asOf, tripsChecked: report.tripsChecked, rows: report.rows.length, totals: report.totals, byTransporter: report.byTransporter } as unknown as Prisma.InputJsonValue;
  const row = await prisma.cutoverSignOff.create({ data: { tenantId: input.tenantId, kind: "TRANSPORTER_FEE_VARIANCE", fingerprint: report.fingerprint, summary, note: input.note?.trim() || null, signedById: input.userId } });
  return { signOff: row, report };
}

/** Opening balances need the variance report signed off as it stands at the cut-over (when it has any differences). */
export async function assertFeeVarianceSigned(tenantId: string, asOf: BusinessDate) {
  const report = await feeVarianceReport(tenantId, asOf);
  if (!report.rows.length) return null;
  const status = await feeVarianceStatus(tenantId, report);
  if (!status.current) {
    throw new DomainError(409, "cutover_variance_unsigned", status.latest ? "The transporter fee variance report changed after it was signed off. Review and sign it again before posting opening balances." : "Sign off the transporter fee variance report before posting opening balances.");
  }
  return status.latest;
}
