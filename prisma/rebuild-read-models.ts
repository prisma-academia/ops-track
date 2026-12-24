/**
 * DM-008: rebuild read models from source.
 *   npm run rebuild:read-models -- [--tenant <id>] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--only kpi,order-pnl,ageing,ai-facts]
 * Safe to run any time: projections are idempotent. Without --only, all of
 * them are rebuilt (AI facts only when --from is given, one row per day).
 */
import "dotenv/config";
import { runWithContext } from "../lib/db/tenant-context";
import { rebuildKpis } from "../lib/read-models/kpi";
import { rebuildOrderPnl } from "../lib/read-models/order-pnl";
import { rebuildAgeing } from "../lib/read-models/ageing";
import { rebuildAiFacts } from "../lib/read-models/ai-facts";

const MODELS = ["kpi", "order-pnl", "ageing", "ai-facts"] as const;

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

async function main() {
  const opts = { tenantId: arg("tenant"), from: arg("from"), to: arg("to") };
  for (const d of [opts.from, opts.to]) if (d && !/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Bad date "${d}" (use YYYY-MM-DD).`);
  const only = (arg("only") ?? MODELS.join(",")).split(",").map((s) => s.trim()).filter(Boolean);
  const unknown = only.filter((m) => !(MODELS as readonly string[]).includes(m));
  if (unknown.length) throw new Error(`Unknown read model(s): ${unknown.join(", ")} (use ${MODELS.join(", ")}).`);
  await runWithContext({ mode: "platform", tenantId: null }, async () => {
    const t0 = Date.now();
    const took = () => `${((Date.now() - t0) / 1000).toFixed(1)} s`;
    if (only.includes("kpi")) console.log(`KPIs: ${(await rebuildKpis(opts)).days} station day(s), ${took()}.`);
    if (only.includes("order-pnl")) console.log(`Order P&L: ${(await rebuildOrderPnl(opts)).orders} order(s), ${took()}.`);
    if (only.includes("ageing")) {
      const r = await rebuildAgeing({ tenantId: opts.tenantId });
      console.log(`Ageing: ${r.parties} counterparty row(s) for ${r.tenants} tenant(s), ${took()}.`);
    }
    if (only.includes("ai-facts")) {
      if (!opts.from) console.log("AI facts: skipped (give --from, and optionally --to).");
      else {
        const r = await rebuildAiFacts({ tenantId: opts.tenantId, from: opts.from, to: opts.to ?? new Date().toISOString().slice(0, 10) });
        console.log(`AI facts: ${r.rows} row(s) over ${r.days} day(s) for ${r.tenants} tenant(s), ${took()}.`);
      }
    }
  });
}

main().then(
  () => process.exit(0),
  (e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); },
);
