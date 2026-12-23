/**
 * PERF-002 (`14` §6): synthetic scale data for load tests and query plans.
 *
 *   npm run seed:scale -- --confirm <database-name> [--profile ci|dev|staging|year1]
 *        [--tenants N] [--stations N] [--days N] [--tenders N] [--end-date YYYY-MM-DD]
 *        [--seed N] [--prefix perf-] [--products PMS,AGO,DPK] [--manifest <file.json>]
 *        [--allow-mixed]
 *   npm run seed:scale -- --dry-run                       # sizes only, no database writes
 *   npm run seed:scale -- --confirm <db> --purge          # delete the synthetic tenants
 *   npm run seed:scale -- --confirm <db> --manifest-only --manifest <file.json>
 *
 * Writes tenants `<prefix>t0001…` with one owner each (owner@<slug>.opstrack.test,
 * password from PERF_SEED_PASSWORD), stations, a tank and price per product,
 * and N days per station: the day (with its stored summary), its tenders, one
 * approved sale per product and the DM-008 KPI rows. Today is left unopened so
 * the morning-rush scenario has days to open.
 *
 * Safety: refuses to run unless --confirm names the database in DATABASE_URL,
 * and refuses a database that holds real (non-synthetic) tenants unless
 * --allow-mixed is given. Re-runnable: finished tenants are skipped and a
 * half-written one (crash mid-way) is removed and written again.
 */
import "dotenv/config";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { PrismaPg } from "@prisma/adapter-pg";
import argon2 from "argon2";
import { PrismaClient, type Prisma } from "../lib/generated/prisma/client";
import { ALL_STATION_PERMISSION_KEYS, ALL_FLEET_PERMISSION_KEYS } from "../lib/auth/permissions";
import {
  addDays,
  businessDates,
  childSeed,
  estimateRows,
  koboToDecimal,
  ownerEmail,
  parseScaleArgs,
  planDay,
  planStation,
  rollUpTenantDay,
  tenantSlug,
  type DayPlan,
  type Product,
  type ScaleManifest,
  type ScaleOptions,
} from "../lib/perf/scale-plan";

/** Marks a tenant whose rows were all written (kept in the platform-only notes field). */
const COMPLETE_MARK = "perf-seed:complete";
const CHUNK = 5000;

function fail(message: string): never {
  console.error(`seed-scale: ${message}`);
  process.exit(1);
}

async function createChunked<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += CHUNK) await write(rows.slice(i, i + CHUNK));
}

async function main() {
  let cmd;
  try {
    cmd = parseScaleArgs(process.argv.slice(2));
  } catch (e) {
    fail(e instanceof Error ? e.message : String(e));
  }
  const o = cmd.options;

  if (cmd.mode === "dry-run") {
    console.log(JSON.stringify({ options: o, rows: estimateRows(o) }, null, 2));
    return;
  }

  const url = process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set.");
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  if (!cmd.confirm || cmd.confirm !== dbName) fail(`pass --confirm ${dbName || "<database-name>"} to write synthetic data to this database.`);

  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const synthetic = { slug: { startsWith: o.prefix } } satisfies Prisma.TenantWhereInput;
    const real = await prisma.tenant.count({ where: { NOT: synthetic } });
    if (real > 0 && !cmd.allowMixed) fail(`this database holds ${real} real tenant(s). Use a staging copy, or pass --allow-mixed if that is intended.`);

    if (cmd.mode === "purge") {
      const { count } = await prisma.tenant.deleteMany({ where: synthetic });
      console.log(`Deleted ${count} synthetic tenant(s) with slug prefix "${o.prefix}".`);
      return;
    }

    if (cmd.mode === "seed") await seed(prisma, o);
    if (cmd.manifestPath) {
      const manifest = await buildManifest(prisma, o);
      writeFileSync(cmd.manifestPath, JSON.stringify(manifest, null, 2));
      console.log(`Manifest for ${manifest.tenants.length} tenant(s) written to ${cmd.manifestPath}.`);
    }
  } finally {
    await prisma.$disconnect();
  }
}

async function seed(prisma: PrismaClient, o: ScaleOptions) {
  const password = process.env.PERF_SEED_PASSWORD;
  if (!password || password.length < 12) fail("set PERF_SEED_PASSWORD (12+ characters) for the synthetic owners.");
  // One hash for every synthetic owner: argon2 is slow on purpose.
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 2 ** 16, timeCost: 3, parallelism: 1 });

  const est = estimateRows(o);
  console.log(`Seeding ${est.tenants} tenant(s) × ${o.stationsPerTenant} station(s) × ${o.days} day(s): ~${est.tenders.toLocaleString()} tenders, ${est.salesLogs.toLocaleString()} sales.`);
  const started = Date.now();
  const dates = businessDates(o.endDate, o.days);
  let written = 0;

  for (let t = 1; t <= o.tenants; t++) {
    const slug = tenantSlug(o.prefix, t);
    const existing = await prisma.tenant.findUnique({ where: { slug }, select: { id: true, notes: true } });
    if (existing?.notes === COMPLETE_MARK) continue;
    if (existing) await prisma.tenant.delete({ where: { id: existing.id } });

    const tenantId = randomUUID();
    const ownerId = randomUUID();
    const orgId = randomUUID();
    await prisma.$transaction([
      prisma.tenant.create({
        data: {
          id: tenantId,
          slug,
          ownerUserId: ownerId,
          name: `Synthetic Energy ${String(t).padStart(4, "0")}`,
          companyEmail: `ops@${slug}.opstrack.test`,
          country: "NG",
          activeModules: ["STATION", "FLEET"],
          trialStartedAt: new Date(`${dates[0]}T00:00:00Z`),
          trialEndsAt: new Date(`${addDays(o.endDate, 365)}T00:00:00Z`),
          ledgerCutoverDate: new Date(`${dates[0]}T00:00:00Z`),
        },
      }),
      prisma.organization.create({ data: { id: orgId, tenantId, name: "Head Office", slug: "head-office", type: "INTERNAL" } }),
      prisma.tenantUser.create({
        data: {
          id: ownerId,
          tenantId,
          email: ownerEmail(slug),
          passwordHash,
          mustChangePassword: false,
          isOwner: true,
          firstName: "Synthetic",
          lastName: "Owner",
          activeModules: ["STATION", "FLEET"],
          stationPermissions: ALL_STATION_PERMISSION_KEYS,
          fleetPermissions: ALL_FLEET_PERMISSION_KEYS,
        },
      }),
    ]);

    // tenant-day roll-ups, by date
    const byDate = new Map<string, Array<Pick<DayPlan, "status" | "totals">>>();

    for (let s = 1; s <= o.stationsPerTenant; s++) {
      const plan = planStation(o, t, s);
      const stationId = randomUUID();
      const tankIds = Object.fromEntries(o.products.map((p) => [p, randomUUID()])) as Record<Product, string>;
      await prisma.station.create({ data: { id: stationId, tenantId, organizationId: orgId, code: plan.code, name: plan.name, state: plan.state, location: `${plan.name}, ${plan.state}` } });
      await prisma.tank.createMany({
        data: o.products.map((p) => ({ id: tankIds[p], tenantId, stationId, name: `${p} Tank 1`, productType: p, capacity: plan.tankCapacity[p], currentLiters: Math.round(plan.tankCapacity[p] / 2) })),
      });
      await prisma.priceControl.createMany({
        data: o.products.map((p) => ({ tenantId, organizationId: orgId, stationId, productType: p, pricePerLiter: koboToDecimal(plan.priceKobo[p]), effectiveFrom: new Date(`${dates[0]}T00:00:00Z`) })),
      });

      const days: Prisma.StationDayCreateManyInput[] = [];
      const tenders: Prisma.StationDayTenderCreateManyInput[] = [];
      const sales: Prisma.SalesLogCreateManyInput[] = [];
      const kpis: Prisma.KpiStationDayCreateManyInput[] = [];
      dates.forEach((date, i) => {
        const daysAgo = dates.length - 1 - i;
        const day = planDay(o, plan, tankIds, childSeed(o.seed, t, s, i), date, daysAgo);
        const dayId = randomUUID();
        const businessDate = new Date(`${date}T00:00:00Z`);
        const openedAt = new Date(`${date}T05:30:00Z`);
        const submittedAt = new Date(`${date}T20:30:00Z`);
        const approved = day.status === "APPROVED" || day.status === "LOCKED";
        days.push({
          id: dayId,
          tenantId,
          stationId,
          businessDate,
          status: day.status,
          version: approved ? 4 : 3,
          openedById: ownerId,
          openedAt,
          submittedById: ownerId,
          submittedAt,
          ...(approved ? { approvedById: ownerId, approvedAt: new Date(`${addDays(date, 1)}T09:00:00Z`) } : {}),
          ...(day.status === "LOCKED" ? { lockedAt: new Date(`${addDays(date, 14)}T01:00:00Z`) } : {}),
          summary: day.summary as unknown as Prisma.InputJsonValue,
        });
        day.tenders.forEach((tender, k) => {
          tenders.push({ tenantId, dayId, method: tender.method, amount: koboToDecimal(tender.amountKobo), createdById: ownerId, createdAt: new Date(openedAt.getTime() + (k + 1) * 60_000) });
        });
        for (const sale of day.sales) {
          sales.push({
            tenantId,
            stationId,
            recordedById: ownerId,
            productType: sale.product,
            litersSold: sale.litres,
            pricePerLiter: koboToDecimal(sale.priceKobo),
            amountPos: koboToDecimal(sale.posKobo),
            amountTransfer: koboToDecimal(sale.transferKobo),
            logDate: businessDate,
            status: "APPROVED",
            approvedById: ownerId,
            approvedAt: submittedAt,
            createdAt: submittedAt,
          });
        }
        for (const k of day.kpi) kpis.push({ tenantId, stationId, businessDate, dayStatus: day.status, ...k });
        const list = byDate.get(date) ?? [];
        list.push({ status: day.status, totals: day.totals });
        byDate.set(date, list);
      });

      await createChunked(days, (data) => prisma.stationDay.createMany({ data }));
      await createChunked(tenders, (data) => prisma.stationDayTender.createMany({ data }));
      await createChunked(sales, (data) => prisma.salesLog.createMany({ data }));
      await createChunked(kpis, (data) => prisma.kpiStationDay.createMany({ data }));
      written += tenders.length;
    }

    await createChunked(
      [...byDate].map(([date, rows]) => ({ tenantId, businessDate: new Date(`${date}T00:00:00Z`), ...rollUpTenantDay(rows) })),
      (data) => prisma.kpiTenantDay.createMany({ data }),
    );
    await prisma.tenant.update({ where: { id: tenantId }, data: { notes: COMPLETE_MARK } });
    const secs = (Date.now() - started) / 1000;
    console.log(`  ${slug} done (${t}/${o.tenants}, ${written.toLocaleString()} tenders so far, ${secs.toFixed(0)} s).`);
  }
  console.log(`Seeded in ${((Date.now() - started) / 1000).toFixed(1)} s. Run ANALYZE before reading query plans.`);
}

async function buildManifest(prisma: PrismaClient, o: ScaleOptions): Promise<ScaleManifest> {
  const tenants = await prisma.tenant.findMany({
    where: { slug: { startsWith: o.prefix }, notes: COMPLETE_MARK },
    orderBy: { slug: "asc" },
    select: { slug: true, stations: { select: { id: true, code: true }, orderBy: { code: "asc" } } },
  });
  return {
    version: 1,
    prefix: o.prefix,
    nextBusinessDate: addDays(o.endDate, 1),
    tenants: tenants.map((t) => ({ slug: t.slug, ownerEmail: ownerEmail(t.slug), stations: t.stations })),
  };
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("seed-scale failed:", e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
