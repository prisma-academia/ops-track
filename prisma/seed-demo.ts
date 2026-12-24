/**
 * D-04: a synthetic but realistic Nigerian demo dataset.
 *
 *   npm run seed:demo                       # (re)create both demo workspaces
 *   npm run seed:demo -- --purge            # delete them and stop
 *   npm run seed:demo -- --days 90          # shorter history (default 120)
 *   npm run seed:demo -- --allow-mixed      # the database holds other workspaces too
 *   npm run seed:demo -- --confirm <db>     # required when NODE_ENV=production
 *   npm run seed:demo -- --password <pw>    # demo login password (else DEMO_PASSWORD); for one-off
 *                                           # container commands that cannot set env
 *
 * Two workspaces, both on a 30-day trial:
 *   demo-arewa-petroleum  four stations in Kano, Kaduna and Abuja (dips,
 *                         shifts, receipts, sales, tenders, credit clients,
 *                         invoices, expenses, lodgements, exceptions)
 *   demo-sahel-haulage    a haulier on Lagos/Port Harcourt to Kano/Kaduna/Abuja
 *                         lanes (trips, driver cash, incidents, settlements)
 *
 * Idempotent: only these two workspaces are touched; each run deletes them
 * (through the workspace purge, so the append-only ledger and audit tables
 * allow it) and writes them again. Run it against a migrated database after
 * `npm run db:seed` (the billing catalogue is seeded here too if missing).
 * Logins: the e-mails printed at the end, password from DEMO_PASSWORD (a
 * fixed default only outside production). Journals come from the existing
 * posting services, so the books balance; station day summaries, KPIs,
 * order P&L and ageing come from their own builders.
 */
import "dotenv/config";
import argon2 from "argon2";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../lib/generated/prisma/client";
import { seedBillingCatalogue } from "../lib/billing/catalogue";
import { purgeTenant } from "../lib/db/repositories/tenant-deletion";
import { prisma } from "../lib/db/client";
import { runWithContext } from "../lib/db/tenant-context";
import { computeDaySummary, frozenTankSheet } from "../lib/station/day";
import { syncStationDay } from "../lib/ledger/station-day";
import { syncExpense } from "../lib/ledger/expense";
import { syncClientPayment } from "../lib/ledger/client-payments";
import { syncSettlement } from "../lib/ledger/settlement";
import { syncLodgement } from "../lib/ledger/cash-custody";
import { syncFleetPayment } from "../lib/ledger/fleet-payments";
import { syncIncidentRecovery, syncTripCash } from "../lib/fleet/fleet-ledger";
import { postEvent } from "../lib/ledger/events";
import { openingBalances, productLifted, stationReceipt, transitLoss } from "../lib/ledger/posting-rules";
import { rebuildKpis } from "../lib/read-models/kpi";
import { rebuildOrderPnl } from "../lib/read-models/order-pnl";
import { rebuildAgeing } from "../lib/read-models/ageing";
import { DEMO_SLUGS } from "./seed-demo/data";
import { addDays, lagosToday, money } from "./seed-demo/helpers";
import { seedStationChain, type SeedCtx, type StationChainResult } from "./seed-demo/station-chain";
import { seedFleet } from "./seed-demo/fleet";

const TZ = "Africa/Lagos";
/** Local development only: production needs DEMO_PASSWORD. */
const DEV_DEFAULT_PASSWORD = "OpsTrack-Demo-2026!";

const argv = process.argv.slice(2);
const flag = (name: string) => argv.includes(`--${name}`);
const arg = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

function fail(message: string): never {
  console.error(`seed-demo: ${message}`);
  process.exit(1);
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set.");
  const dbName = decodeURIComponent(new URL(url).pathname.replace(/^\//, ""));
  const production = process.env.NODE_ENV === "production";
  if (production && arg("confirm") !== dbName) fail(`NODE_ENV is production: pass --confirm ${dbName || "<database-name>"} to write demo workspaces here.`);
  const password = arg("password") || process.env.DEMO_PASSWORD || (production ? "" : DEV_DEFAULT_PASSWORD);
  if (password.length < 12) fail("set DEMO_PASSWORD or pass --password (12+ characters) for the demo logins.");
  const daysArg = Number(arg("days") ?? 120);
  if (!Number.isInteger(daysArg) || daysArg < 35 || daysArg > 400) fail("--days must be a whole number from 35 to 400.");

  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  try {
    const others = await db.tenant.count({ where: { slug: { notIn: [...DEMO_SLUGS] } } });
    if (others > 0 && !flag("allow-mixed")) fail(`this database holds ${others} other workspace(s). Use an empty database, or pass --allow-mixed if that is intended (only the demo workspaces are touched).`);

    for (const slug of DEMO_SLUGS) {
      const existing = await db.tenant.findUnique({ where: { slug }, select: { id: true } });
      if (!existing) continue;
      await db.tenant.update({ where: { id: existing.id }, data: { status: "PENDING_DELETION", deletionDueAt: new Date(Date.now() - 60_000) } });
      const r = await purgeTenant(existing.id, new Date());
      if (!r.deleted) fail(`could not delete the old ${slug}: ${r.reason}`);
      console.log(`Deleted the old ${slug}.`);
    }
    if (flag("purge")) return;

    const started = Date.now();
    console.log("Billing catalogue:", await seedBillingCatalogue(db));
    const trial = await db.billingPlanVersion.findFirst({ where: { plan: { code: "trial" }, status: "ACTIVE" }, orderBy: { version: "desc" }, select: { id: true } });
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 2 ** 16, timeCost: 3, parallelism: 1 });
    const now = new Date();
    const today = lagosToday(now);
    const days = Array.from({ length: daysArg }, (_, k) => addDays(today, k - daysArg));
    const ctx: SeedCtx = { db, passwordHash, days, today, now, trialPlanVersionId: trial?.id ?? null, seed: 20261224 };
    console.log(`Seeding ${days[0]} to ${days[days.length - 1]} (${days.length} days), today ${today} left open.`);

    const station = await seedStationChain(ctx);
    console.log(`Station chain written (${((Date.now() - started) / 1000).toFixed(0)} s).`);
    const fleet = await seedFleet(ctx);
    console.log(`Fleet written (${((Date.now() - started) / 1000).toFixed(0)} s).`);

    await runWithContext({ mode: "platform", tenantId: null }, async () => {
      await postStationBooks(station, days);
      await postFleetBooks(fleet.tenantId);
      for (const tenantId of [station.tenantId, fleet.tenantId]) {
        await rebuildKpis({ tenantId });
        await rebuildOrderPnl({ tenantId });
        await rebuildAgeing({ tenantId });
      }
    });

    await db.activityLog.createMany({
      data: [
        { tenantId: station.tenantId, actorType: "SYSTEM", module: "STATION", action: "demo.seeded", targetType: "Tenant", targetId: station.tenantId, afterJson: { days: days.length, from: days[0], to: days[days.length - 1] } },
        { tenantId: fleet.tenantId, actorType: "SYSTEM", module: "FLEET", action: "demo.seeded", targetType: "Tenant", targetId: fleet.tenantId, afterJson: { days: days.length, from: days[0], to: days[days.length - 1] } },
      ],
    });
    const journals = await db.journal.count({ where: { tenantId: { in: [station.tenantId, fleet.tenantId] } } });
    console.log(`\nDone in ${((Date.now() - started) / 1000).toFixed(0)} s: ${journals} journals posted.`);
    console.log(`\nWorkspace ${DEMO_SLUGS[0]}:\n  ${station.logins.join("\n  ")}`);
    console.log(`\nWorkspace ${DEMO_SLUGS[1]}:\n  ${fleet.logins.join("\n  ")}`);
    console.log(`\nPassword: ${arg("password") ? "the --password value" : process.env.DEMO_PASSWORD ? "the value of DEMO_PASSWORD" : `${DEV_DEFAULT_PASSWORD} (local default; set DEMO_PASSWORD to change it)`}`);
  } finally {
    await db.$disconnect();
  }
}

/** Opening balances, day summaries and every station-chain posting, through the existing services. */
async function postStationBooks(r: StationChainResult, days: string[]) {
  const tenantId = r.tenantId;
  await postEvent(
    openingBalances({
      lines: [
        ...r.openingStock.map((o) => ({ code: "1300", side: "debit" as const, amount: money(o.value), stationId: o.stationId, productCode: o.product, litres: String(o.litres), memo: "Opening stock count" })),
        ...r.floats.map((f) => ({ code: "1000", side: "debit" as const, amount: money(f.amount), stationId: f.stationId, memo: "Cash float" })),
        { code: "1100", side: "debit", amount: "25000000.00", memo: "Bank balances at go-live" },
      ],
    }),
    { tenantId, businessDate: days[0], idempotencyKey: `demo-opening:${tenantId}`, sourceId: tenantId, createdById: r.ownerId, description: "Opening balances at go-live" },
  );

  // Freeze each closed day's summary the way submit/approve does, then post the approved ones.
  const stationDays = await prisma.stationDay.findMany({ where: { tenantId, status: { not: "OPEN" } }, select: { id: true, stationId: true, businessDate: true, status: true }, orderBy: { businessDate: "asc" } });
  for (const d of stationDays) {
    const day = d.businessDate.toISOString().slice(0, 10);
    const summary = await computeDaySummary(tenantId, d.stationId, day, TZ);
    const tankSheet = await frozenTankSheet(tenantId, d.stationId, day);
    await prisma.stationDay.update({ where: { id: d.id }, data: { summary: { ...summary, tankSheet } as object } });
  }
  // Supplier prepayments before the product they paid for is lifted.
  const supplierPayments = await prisma.transaction.findMany({ where: { tenantId, type: "OUTFLOW" }, select: { id: true }, orderBy: { createdAt: "asc" } });
  for (const t of supplierPayments) await syncFleetPayment(t.id);
  for (const w of r.receipts) {
    const base = { tenantId, businessDate: w.day, sourceId: w.waybillId, createdById: r.ownerId };
    const dims = { tripId: w.waybillId, productCode: w.product };
    await postEvent(productLifted({ landedCost: money(w.loaded * w.landed), litres: String(w.loaded), supplierId: w.supplierId, prepaid: true, ...dims }), { ...base, idempotencyKey: `demo-waybill:${w.waybillId}:lifted` });
    await postEvent(stationReceipt({ value: money(w.received * w.landed), litres: String(w.received), stationId: w.stationId, ...dims }), { ...base, idempotencyKey: `demo-waybill:${w.waybillId}:received` });
    if (w.loaded > w.received) await postEvent(transitLoss({ value: money((w.loaded - w.received) * w.landed), litres: String(w.loaded - w.received), chargedTo: "company", ...dims }), { ...base, idempotencyKey: `demo-waybill:${w.waybillId}:loss` });
  }
  let failed = 0;
  const approved = stationDays.filter((d) => d.status === "APPROVED" || d.status === "LOCKED");
  for (const d of approved) {
    try {
      await syncStationDay(d.id);
    } catch (e) {
      failed++;
      console.error(`Station day ${d.id}: ${e instanceof Error ? e.message : e}`);
    }
  }
  const expenses = await prisma.expense.findMany({ where: { tenantId, status: { in: ["APPROVED", "VOIDED"] } }, select: { id: true } });
  for (const e of expenses) await syncExpense(e.id);
  const lodgements = await prisma.cashMovement.findMany({ where: { tenantId, type: "LODGEMENT" }, select: { id: true } });
  for (const l of lodgements) await syncLodgement(l.id);
  const refs = await prisma.clientWalletLedger.findMany({ where: { tenantId, type: { in: ["DEPOSIT", "INVOICE_PAYMENT"] }, reference: { not: null } }, select: { reference: true }, distinct: ["reference"] });
  for (const p of refs) await syncClientPayment(tenantId, p.reference!);
  console.log(`Station books: ${stationDays.length} day summaries, ${approved.length} days posted (${failed} failed), ${r.receipts.length} receipts, ${expenses.length} expenses, ${lodgements.length} lodgements, ${refs.length} client payments.`);
}

/** Fleet postings through the existing services: payments, settlements, driver cash, insurance recoveries, expenses. */
async function postFleetBooks(tenantId: string) {
  const payments = await prisma.transaction.findMany({ where: { tenantId, type: "OUTFLOW", category: { in: ["SUPPLIER_PAYMENT", "TRANSPORT_PAYMENT"] } }, select: { id: true } });
  for (const t of payments) await syncFleetPayment(t.id);
  const settlements = await prisma.tripSettlement.findMany({ where: { tenantId, status: "APPROVED" }, select: { id: true } });
  for (const s of settlements) await syncSettlement(s.id);
  const cashTrips = await prisma.tripCashLine.findMany({ where: { tenantId }, select: { transportId: true }, distinct: ["transportId"] });
  for (const t of cashTrips) await syncTripCash(tenantId, t.transportId);
  const claims = await prisma.tripIncident.findMany({ where: { tenantId, claimStatus: { not: "NONE" } }, select: { id: true } });
  for (const c of claims) await syncIncidentRecovery(tenantId, c.id);
  const expenses = await prisma.expense.findMany({ where: { tenantId, status: "APPROVED" }, select: { id: true } });
  for (const e of expenses) await syncExpense(e.id);
  console.log(`Fleet books: ${payments.length} payments, ${settlements.length} settlements, driver cash on ${cashTrips.length} trips, ${claims.length} insurance claim(s), ${expenses.length} expenses.`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error("seed-demo failed:", e instanceof Error ? (e.stack ?? e.message) : e);
    process.exit(1);
  },
);
