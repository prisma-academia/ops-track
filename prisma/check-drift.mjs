// OPS-003 CI gate: replays prisma/migrations into an in-memory Postgres
// (PGlite, no Docker/shadow DB needed) and compares the result with a database
// built straight from schema.prisma. Exits 2 on drift, 1 on a broken migration.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";

const root = path.resolve(import.meta.dirname, "..");
const migDir = path.join(root, "prisma", "migrations");
const prismaCli = path.join(root, "node_modules", "prisma", "build", "index.js");
const fullSql = execFileSync(
  process.execPath,
  [prismaCli, "migrate", "diff", "--from-empty", "--to-schema", "prisma/schema.prisma", "--script"],
  { cwd: root, encoding: "utf8" },
);

async function snapshot(db) {
  const q = async (sql) => (await db.query(sql)).rows;
  return {
    columns: await q(`SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema='public' ORDER BY 1,2`),
    indexes: await q(`SELECT indexname, indexdef FROM pg_indexes WHERE schemaname='public' ORDER BY 1`),
    constraints: await q(`SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE connamespace='public'::regnamespace ORDER BY 1`),
    enums: await q(`SELECT t.typname, string_agg(e.enumlabel, ',' ORDER BY e.enumlabel) AS labels FROM pg_type t JOIN pg_enum e ON e.enumtypid=t.oid GROUP BY 1 ORDER BY 1`),
  };
}

// Database-only guarantees that schema.prisma cannot express (check
// constraints, constraint triggers). They must exist in the migrations; they
// are not drift. Plain triggers are listed too, so dropping one fails the gate.
const DB_ONLY = {
  constraints: ["journal_lines_one_side", "journals_period_matches_date", "journals_number_positive", "journals_balanced", "journal_lines_balanced",
    "sync_tanks", "sync_pumps", "sync_nozzles", "sync_price_controls", "sync_station_days", "sync_shift_logs",
    // ARCH-012: composite tenant foreign keys
    "notification_deliveries_tenant_message_fkey", "client_invoices_tenant_client_fkey", "client_invoice_lines_tenant_invoice_fkey",
    "client_invoice_lines_tenant_fuel_order_fkey", "client_invoice_payments_tenant_invoice_fkey"],
  triggers: ["journals_balanced", "journal_lines_balanced", "journals_immutable", "journal_lines_immutable", "journals_period_open",
    // ARCH-009: sync change log
    "sync_tanks", "sync_pumps", "sync_nozzles", "sync_price_controls", "sync_station_days", "sync_shift_logs"],
  // ARCH-012: row level security pilot, [table, policy]; RLS must be enabled on the table.
  policies: [
    ["notification_channel_settings", "notification_channel_settings_tenant_wall"],
    ["notification_messages", "notification_messages_tenant_wall"],
    ["notification_deliveries", "notification_deliveries_tenant_wall"],
    ["client_invoices", "client_invoices_tenant_wall"],
    ["client_invoice_lines", "client_invoice_lines_tenant_wall"],
    ["client_invoice_payments", "client_invoice_payments_tenant_wall"],
    ["client_invoice_counters", "client_invoice_counters_tenant_wall"],
    ["TenantAiSettings", "TenantAiSettings_tenant_wall"],
    ["AiInteraction", "AiInteraction_tenant_wall"],
    ["AiInsight", "AiInsight_tenant_wall"],
  ],
};

const fromMigrations = new PGlite();
const dirs = fs.readdirSync(migDir).filter((d) => fs.statSync(path.join(migDir, d)).isDirectory()).sort();
for (const d of dirs) {
  try {
    await fromMigrations.exec(fs.readFileSync(path.join(migDir, d, "migration.sql"), "utf8"));
  } catch (e) {
    console.error(`✗ migration ${d} failed: ${e.message}`);
    process.exit(1);
  }
}
const fromSchema = new PGlite();
await fromSchema.exec(fullSql);

const triggers = new Set((await fromMigrations.query(`SELECT tgname FROM pg_trigger WHERE NOT tgisinternal OR tgconstraint <> 0`)).rows.map((r) => r.tgname));
const constraintNames = new Set((await fromMigrations.query(`SELECT conname FROM pg_constraint WHERE connamespace='public'::regnamespace`)).rows.map((r) => r.conname));
let missing = 0;
for (const t of DB_ONLY.triggers) if (!triggers.has(t)) { missing++; console.log(`missing database-only trigger ${t}`); }
for (const c of DB_ONLY.constraints) if (!constraintNames.has(c)) { missing++; console.log(`missing database-only constraint ${c}`); }
const policies = new Set((await fromMigrations.query(`SELECT tablename || '.' || policyname AS k FROM pg_policies WHERE schemaname='public'`)).rows.map((r) => r.k));
const rlsTables = new Set((await fromMigrations.query(`SELECT relname FROM pg_class WHERE relnamespace='public'::regnamespace AND relrowsecurity`)).rows.map((r) => r.relname));
for (const [t, p] of DB_ONLY.policies) {
  if (!policies.has(`${t}.${p}`)) { missing++; console.log(`missing database-only policy ${p} on ${t}`); }
  if (!rlsTables.has(t)) { missing++; console.log(`row level security not enabled on ${t}`); }
}
if (missing) {
  console.error(`✗ ${missing} database-only guarantee(s) missing from the migrations.`);
  process.exit(2);
}

const a = await snapshot(fromMigrations);
a.constraints = a.constraints.filter((r) => !DB_ONLY.constraints.includes(r.conname));
const b = await snapshot(fromSchema);
let diffs = 0;
for (const kind of Object.keys(a)) {
  const A = new Set(a[kind].map((r) => JSON.stringify(r)));
  const B = new Set(b[kind].map((r) => JSON.stringify(r)));
  for (const r of A) if (!B.has(r)) { diffs++; console.log(`only in migrations [${kind}] ${r}`); }
  for (const r of B) if (!A.has(r)) { diffs++; console.log(`only in schema.prisma [${kind}] ${r}`); }
}
if (diffs) {
  console.error(`✗ ${diffs} difference(s): create a migration with \`npm run db:migrate\`.`);
  process.exit(2);
}
console.log(`✓ ${dirs.length} migrations match schema.prisma`);
