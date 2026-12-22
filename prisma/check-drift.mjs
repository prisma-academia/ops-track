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

const a = await snapshot(fromMigrations);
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
