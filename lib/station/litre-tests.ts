import type { LitreTestKind } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { EXCEPTION_RULES, dueAtFor } from "@/lib/exceptions/rules";
import { resolveRecalibrationTasks } from "@/lib/exceptions/recalibration";
import { addDays, businessDateOf, businessDayWindow, daysBetween, fromDbDate, toDbDate, type BusinessDate } from "@/lib/shared/time";
import { getTenantPolicy, type TenantPolicyDoc } from "@/lib/tenant/policy";

/**
 * STN-011 (US-3.11, US-16.1, `13` S5): litre tests and calibration per nozzle,
 * and the station's compliance pack.
 *
 * A litre test fills a calibrated measure (10 L, 20 L) from a nozzle:
 *
 *   deviation % = (measured − pump reading) / pump reading × 100
 *
 * Negative is under-dispensing (the customer gets less than the pump shows).
 * Beyond the tolerance the nozzle fails and an EQUIPMENT_FAULT exception is
 * raised on it. Each test sets when the next one is due; the daily job alerts
 * 7 days before and when it is overdue.
 */

/**
 * Built-in maximum permissible error on an in-service fuel dispenser, ± % (OIML R117
 * in-service figure). Q27 (owner decision 2026-12-24): the tolerance and both intervals
 * are tenant policy fields (`litreTests` in lib/tenant/policy.ts) with these values as
 * defaults; each business confirms them against the current NMDPRA / Weights and
 * Measures rules. These constants are only the defaults.
 */
export const LITRE_TEST_TOLERANCE_PCT = 0.5;
/** Default interval to the next test, in days, when none is given (policy default). */
export const NEXT_DUE_DAYS: Record<LitreTestKind, number> = { LITRE_TEST: 30, CALIBRATION: 365 };

/** Q27: the tenant's tolerance and intervals from its policy at a moment. */
export function litreTestRules(policy: Partial<Pick<TenantPolicyDoc, "litreTests">>) {
  const lt = policy.litreTests;
  return {
    tolerancePct: lt?.tolerancePct ?? LITRE_TEST_TOLERANCE_PCT,
    nextDueDays: { LITRE_TEST: lt?.testIntervalDays ?? NEXT_DUE_DAYS.LITRE_TEST, CALIBRATION: lt?.calibrationIntervalDays ?? NEXT_DUE_DAYS.CALIBRATION } as Record<LitreTestKind, number>,
  };
}
const DUE_SOON_DAYS = 7;

export type LitreTestInput = {
  nozzleId: string;
  kind?: LitreTestKind;
  testedAt?: Date | null;
  pumpLitres: number;
  measuredLitres: number;
  testedBy?: string | null;
  certificateNumber?: string | null;
  certificateUrl?: string | null;
  nextDueAt?: BusinessDate | null;
  note?: string | null;
};

const n = (v: unknown) => Number(v ?? 0);
const r3 = (v: number) => Math.round(v * 1000) / 1000;

/** Deviation and pass/fail of one test (pure). */
export function litreTestResult(pumpLitres: number, measuredLitres: number, tolerancePct = LITRE_TEST_TOLERANCE_PCT) {
  if (!(pumpLitres > 0)) throw new DomainError(400, "validation_error", "Enter what the pump showed.");
  const deviationPct = r3(((measuredLitres - pumpLitres) / pumpLitres) * 100);
  return { deviationPct, withinTolerance: Math.abs(deviationPct) <= tolerancePct + 1e-9, underDispensing: deviationPct < 0 };
}

async function nozzleAt(tenantId: string, stationId: string, nozzleId: string) {
  const nozzle = await prisma.nozzle.findFirst({
    where: { id: nozzleId, tenantId, pump: { stationId } },
    select: { id: true, name: true, pumpId: true, pump: { select: { name: true, tank: { select: { productType: true } } } } },
  });
  if (!nozzle) throw new DomainError(404, "not_found", "Nozzle not found at this station.");
  return nozzle;
}

export async function recordLitreTest(actor: TenantActor, stationId: string, input: LitreTestInput) {
  const nozzle = await nozzleAt(actor.tenantId, stationId, input.nozzleId);
  if (!(input.measuredLitres >= 0)) throw new DomainError(400, "validation_error", "Enter what the measure holds.");
  const kind = input.kind ?? "LITRE_TEST";
  const testedAt = input.testedAt ?? new Date();
  if (testedAt.getTime() > Date.now() + 5 * 60_000) throw new DomainError(400, "validation_error", "The test time can't be in the future.");
  // Q27: judged by the policy in force when the test was done; the tolerance used is stored on the test.
  const policy = await getTenantPolicy(actor.tenantId, testedAt);
  const rules = litreTestRules(policy);
  const { deviationPct, withinTolerance, underDispensing } = litreTestResult(input.pumpLitres, input.measuredLitres, rules.tolerancePct);
  const testedDay = businessDateOf(testedAt, policy.timezone);
  const nextDue = input.nextDueAt ?? addDays(testedDay, rules.nextDueDays[kind]);
  if (daysBetween(testedDay, nextDue) < 0) throw new DomainError(400, "validation_error", "The next test can't be due before this one.");
  const note = input.note?.trim() || null;

  return prisma.$transaction(async (tx) => {
    const test = await tx.litreTest.create({
      data: {
        tenantId: actor.tenantId,
        stationId,
        nozzleId: nozzle.id,
        kind,
        testedAt,
        pumpLitres: input.pumpLitres,
        measuredLitres: input.measuredLitres,
        deviationPct,
        tolerancePct: rules.tolerancePct,
        withinTolerance,
        testedBy: input.testedBy?.trim() || null,
        certificateNumber: input.certificateNumber?.trim() || null,
        certificateUrl: input.certificateUrl || null,
        nextDueAt: toDbDate(nextDue),
        note,
        recordedById: actor.userId,
      },
    });
    if (!withinTolerance) {
      const severity = underDispensing ? "HIGH" : EXCEPTION_RULES.EQUIPMENT_FAULT.severity;
      const ticket = await tx.ticket.create({
        data: {
          tenantId: actor.tenantId,
          stationId,
          raisedById: actor.userId,
          category: "EQUIPMENT_FAULT",
          severity,
          dueAt: dueAtFor(severity, new Date()),
          origin: "SYSTEM",
          pumpId: nozzle.pumpId,
          nozzleId: nozzle.id,
          title: `${nozzle.pump.name} ${nozzle.name} failed its ${kind === "CALIBRATION" ? "calibration check" : "litre test"} (${deviationPct > 0 ? "+" : ""}${deviationPct}%)`,
          description: `The pump showed ${input.pumpLitres} L; the measure held ${input.measuredLitres} L. ${underDispensing ? "It is under-dispensing: customers get less than they pay for." : "It is over-dispensing: the station is giving away fuel."} Tolerance ±${rules.tolerancePct}%. Have it recalibrated and record a new test.${note ? ` Note: ${note}` : ""}`,
          status: "OPEN",
          sourceKey: `litre-test:${test.id}`,
        },
        select: { id: true },
      });
      await tx.litreTest.update({ where: { id: test.id }, data: { ticketId: ticket.id } });
      return { ...test, ticketId: ticket.id };
    }
    // EXC-001: a passing calibration resolves the pump's recalibration tasks (from a meter-error variance).
    if (kind === "CALIBRATION") await resolveRecalibrationTasks(tx, { tenantId: actor.tenantId, pumpId: nozzle.pumpId, litreTestId: test.id, actorId: actor.userId, now: new Date() });
    return test;
  });
}

type NozzleStatus = "OK" | "DUE_SOON" | "OVERDUE" | "FAILED" | "NEVER_TESTED";

/** Per nozzle at a station: its latest test, when the next is due, and its status; plus the recent log. */
export async function litreTestBoard(tenantId: string, stationId: string, opts: { from?: Date; to?: Date; take?: number } = {}) {
  const station = await prisma.station.findFirst({ where: { id: stationId, tenantId }, select: { id: true, name: true } });
  if (!station) throw new DomainError(404, "not_found", "Station not found.");
  const policy = await getTenantPolicy(tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const [nozzles, tests] = await Promise.all([
    prisma.nozzle.findMany({
      where: { tenantId, pump: { stationId }, status: "ACTIVE" },
      orderBy: [{ pump: { name: "asc" } }, { name: "asc" }],
      select: { id: true, name: true, pump: { select: { name: true, tank: { select: { name: true, productType: true } } } } },
    }),
    prisma.litreTest.findMany({
      where: { tenantId, stationId, ...(opts.from || opts.to ? { testedAt: { ...(opts.from ? { gte: opts.from } : {}), ...(opts.to ? { lt: opts.to } : {}) } } : {}) },
      orderBy: { testedAt: "desc" },
      take: Math.min(opts.take ?? 200, 1000),
    }),
  ]);
  const latest = await prisma.litreTest.findMany({
    where: { tenantId, stationId },
    orderBy: { testedAt: "desc" },
    distinct: ["nozzleId"],
  });
  const latestBy = new Map(latest.map((t) => [t.nozzleId, t]));
  const recorders = [...new Set(tests.map((t) => t.recordedById))];
  const users = recorders.length ? await prisma.tenantUser.findMany({ where: { tenantId, id: { in: recorders } }, select: { id: true, firstName: true, lastName: true, email: true } }) : [];
  const userName = new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email]));
  const label = new Map(nozzles.map((z) => [z.id, `${z.pump.name} · ${z.name}`]));

  const rows = nozzles.map((z) => {
    const t = latestBy.get(z.id);
    const due = t?.nextDueAt ? fromDbDate(t.nextDueAt) : null;
    const left = due ? daysBetween(today, due) : null;
    const status: NozzleStatus = !t ? "NEVER_TESTED" : !t.withinTolerance ? "FAILED" : left !== null && left < 0 ? "OVERDUE" : left !== null && left <= DUE_SOON_DAYS ? "DUE_SOON" : "OK";
    return {
      nozzleId: z.id,
      label: `${z.pump.name} · ${z.name}`,
      tank: z.pump.tank.name,
      product: z.pump.tank.productType,
      status,
      lastTestedAt: t?.testedAt ?? null,
      lastDeviationPct: t ? n(t.deviationPct) : null,
      nextDueAt: due,
      daysLeft: left,
    };
  });
  return {
    station,
    tolerancePct: litreTestRules(policy).tolerancePct,
    testIntervalDays: litreTestRules(policy).nextDueDays.LITRE_TEST,
    calibrationIntervalDays: litreTestRules(policy).nextDueDays.CALIBRATION,
    nozzles: rows,
    summary: {
      nozzles: rows.length,
      overdue: rows.filter((r) => r.status === "OVERDUE").length,
      failed: rows.filter((r) => r.status === "FAILED").length,
      neverTested: rows.filter((r) => r.status === "NEVER_TESTED").length,
      dueSoon: rows.filter((r) => r.status === "DUE_SOON").length,
    },
    tests: tests.map((t) => ({
      id: t.id,
      nozzleId: t.nozzleId,
      nozzle: label.get(t.nozzleId) ?? "Retired nozzle",
      kind: t.kind,
      testedAt: t.testedAt,
      pumpLitres: n(t.pumpLitres),
      measuredLitres: n(t.measuredLitres),
      deviationPct: n(t.deviationPct),
      tolerancePct: n(t.tolerancePct),
      withinTolerance: t.withinTolerance,
      testedBy: t.testedBy,
      certificateNumber: t.certificateNumber,
      certificateUrl: t.certificateUrl,
      nextDueAt: t.nextDueAt ? fromDbDate(t.nextDueAt) : null,
      note: t.note,
      recordedBy: userName.get(t.recordedById) ?? "Former user",
      ticketId: t.ticketId,
    })),
  };
}

/**
 * US-16.1: the station's compliance pack for a period: litre tests and
 * calibrations with the nozzle status, the strapping charts in use per tank,
 * and the approved pump prices. Read by the printable page and the CSV export.
 */
export async function compliancePack(tenantId: string, stationId: string, period: { from: BusinessDate; to: BusinessDate }) {
  const policy = await getTenantPolicy(tenantId);
  const fromAt = businessDayWindow(period.from, policy.timezone).start;
  const toAt = businessDayWindow(period.to, policy.timezone).end;
  const board = await litreTestBoard(tenantId, stationId, { from: fromAt, to: toAt, take: 1000 });
  const [station, tanks, prices] = await Promise.all([
    prisma.station.findFirst({ where: { id: stationId, tenantId }, select: { name: true, code: true, location: true, state: true, lga: true, organization: { select: { name: true } } } }),
    prisma.tank.findMany({
      where: { tenantId, stationId },
      orderBy: { name: "asc" },
      select: { id: true, name: true, productType: true, capacity: true, status: true, strappingCharts: { orderBy: { version: "desc" }, take: 1, select: { version: true, sourceName: true, maxCm: true, maxLiters: true, createdAt: true } } },
    }),
    prisma.priceChange.findMany({
      where: { tenantId, stationId, status: "APPROVED", effectiveFrom: { gte: fromAt, lt: toAt } },
      orderBy: { effectiveFrom: "asc" },
      select: { productType: true, pricePerLiter: true, previousPrice: true, effectiveFrom: true },
    }),
  ]);
  return {
    generatedAt: new Date().toISOString(),
    timezone: policy.timezone,
    period,
    station: { name: station?.name ?? board.station.name, code: station?.code ?? null, address: [station?.location, station?.lga, station?.state].filter(Boolean).join(", ") || null, organization: station?.organization?.name ?? null },
    litreTests: board,
    tanks: tanks.map((t) => {
      const c = t.strappingCharts[0];
      return { name: t.name, product: t.productType, capacity: n(t.capacity), status: t.status, strapping: c ? { version: c.version, source: c.sourceName, maxCm: n(c.maxCm), maxLiters: n(c.maxLiters), uploadedAt: c.createdAt } : null };
    }),
    prices: prices.map((p) => ({ product: p.productType, price: n(p.pricePerLiter), previous: p.previousPrice == null ? null : n(p.previousPrice), effectiveFrom: p.effectiveFrom })),
  };
}

const csvCell = (v: unknown) => {
  const s = v == null ? "" : v instanceof Date ? v.toISOString() : String(v);
  // Leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) && !/^-?\d/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

/** The litre-test log of a pack as CSV. */
export function litreTestCsv(pack: Awaited<ReturnType<typeof compliancePack>>) {
  const head = ["Tested at", "Nozzle", "Kind", "Pump litres", "Measured litres", "Deviation %", "Tolerance %", "Result", "Tested by", "Certificate", "Next due", "Recorded by", "Note"];
  const rows = pack.litreTests.tests.map((t) => [t.testedAt, t.nozzle, t.kind === "CALIBRATION" ? "Calibration" : "Litre test", t.pumpLitres, t.measuredLitres, t.deviationPct, t.tolerancePct, t.withinTolerance ? "Pass" : "Fail", t.testedBy, t.certificateNumber, t.nextDueAt, t.recordedBy, t.note]);
  return [head, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

/** Job: nozzles whose next test is due within 7 days, or overdue, are announced to the people who run the station (once per stage). */
export async function runLitreTestDueAlerts(now = new Date()) {
  const horizon = new Date(now.getTime() + (DUE_SOON_DAYS + 1) * 86_400_000);
  const latest = await prisma.litreTest.findMany({
    where: { nextDueAt: { lte: horizon }, nozzle: { status: "ACTIVE" } },
    orderBy: { testedAt: "desc" },
    distinct: ["nozzleId"],
    take: 5000,
    select: { id: true, tenantId: true, stationId: true, nozzleId: true, nextDueAt: true, alertedAt: true, station: { select: { name: true } }, nozzle: { select: { name: true, pump: { select: { name: true } } } } },
  });
  // distinct picks the newest row among those due; skip nozzles that have a newer test not yet due.
  const newer = latest.length
    ? await prisma.litreTest.findMany({ where: { nozzleId: { in: latest.map((l) => l.nozzleId) } }, orderBy: { testedAt: "desc" }, distinct: ["nozzleId"], select: { id: true, nozzleId: true } })
    : [];
  const newest = new Map(newer.map((x) => [x.nozzleId, x.id]));
  const byTenant = new Map<string, { id: string; stage: number; line: string }[]>();
  const tz = new Map<string, string>();
  for (const t of latest) {
    if (newest.get(t.nozzleId) !== t.id || !t.nextDueAt) continue;
    if (!tz.has(t.tenantId)) tz.set(t.tenantId, (await getTenantPolicy(t.tenantId, now)).timezone);
    const today = businessDateOf(now, tz.get(t.tenantId));
    const left = daysBetween(today, fromDbDate(t.nextDueAt));
    const stage = left < 0 ? 0 : left <= DUE_SOON_DAYS ? DUE_SOON_DAYS : null;
    if (stage === null || (t.alertedAt !== null && t.alertedAt <= stage)) continue;
    const when = left < 0 ? `overdue since ${fromDbDate(t.nextDueAt)}` : left === 0 ? "due today" : `due in ${left} day${left === 1 ? "" : "s"}`;
    byTenant.set(t.tenantId, [...(byTenant.get(t.tenantId) ?? []), { id: t.id, stage, line: `• ${t.station.name}: ${t.nozzle.pump.name} ${t.nozzle.name} litre test ${when}` }]);
  }
  let notices = 0;
  for (const [tenantId, list] of byTenant) {
    const recipients = await prisma.tenantUser.findMany({
      where: { tenantId, status: "ACTIVE", OR: [{ isOwner: true }, { stationPermissions: { hasSome: [PERMISSIONS.TENANT_STATION_DAY_APPROVE.key] } }] },
      select: { id: true },
    });
    await prisma.$transaction(async (tx) => {
      if (recipients.length) {
        const message = await tx.notificationMessage.create({
          data: {
            tenantId,
            module: "STATION",
            title: list.some((l) => l.stage === 0) ? "Litre tests overdue" : "Litre tests due soon",
            body: `${list.map((l) => l.line).join("\n")}\n\nRecord the test on the station page (Litre tests).`,
            channels: ["IN_APP"],
            audienceType: "USERS",
            audienceIds: recipients.map((r) => r.id),
            audienceActorType: "TENANT_USER",
            createdById: null,
            status: "SENT",
            sentAt: now,
          },
        });
        await tx.notificationDelivery.createMany({
          data: recipients.map((r) => ({ tenantId, messageId: message.id, userId: r.id, actorType: "TENANT_USER" as const, channel: "IN_APP" as const, status: "SENT" as const, sentAt: now })),
        });
      }
      for (const l of list) await tx.litreTest.update({ where: { id: l.id }, data: { alertedAt: l.stage } });
    });
    if (recipients.length) notices++;
  }
  return { nozzlesDue: [...byTenant.values()].reduce((s, l) => s + l.length, 0), tenantsNotified: notices };
}
