/**
 * DM-008: rebuild KPI read models from source.
 *   npm run rebuild:read-models -- [--tenant <id>] [--from YYYY-MM-DD] [--to YYYY-MM-DD]
 * Safe to run any time: projections are idempotent.
 */
import "dotenv/config";
import { runWithContext } from "../lib/db/tenant-context";
import { rebuildKpis } from "../lib/read-models/kpi";

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const opts = { tenantId: arg("tenant"), from: arg("from"), to: arg("to") };
  for (const d of [opts.from, opts.to]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Bad date "${d}" (use YYYY-MM-DD).`);
  const started = Date.now();
  const r = await runWithContext({ mode: "platform", tenantId: null }, () => rebuildKpis(opts));
  console.log(`Rebuilt KPIs for ${r.days} station day(s) in ${((Date.now() - started) / 1000).toFixed(1)} s.`);
}

main().then(
  () => process.exit(0),
  (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); },
);
