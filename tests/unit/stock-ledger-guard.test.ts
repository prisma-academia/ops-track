import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * DM-005: tank.currentLiters is a projection of the stock ledger. Only the
 * stock movement service may change it on an existing tank; everyone else
 * goes through StockMovementService (amounts) or setTankLevel (levels).
 */
const ALLOWED = new Set(["lib/inventory/stock-movement-service.ts"]);
const ROOTS = ["app", "lib", "prisma"];

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "generated" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else if (/\.(ts|tsx|mts|mjs)$/.test(name)) yield p;
  }
}

describe("DM-005 stock ledger guard", () => {
  it("nothing outside the stock movement service writes tank.currentLiters on an update", { timeout: 30_000 }, () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of files(root)) {
        const rel = file.replace(/\\/g, "/");
        if (ALLOWED.has(rel)) continue;
        const src = readFileSync(file, "utf8");
        for (const m of src.matchAll(/\.tank\.(update|updateMany|upsert)\(\{[\s\S]{0,600}?\}\);/g)) {
          if (/currentLiters\s*:/.test(m[0]) || /currentLiters\s*[,}]/.test(m[0].replace(/where:\s*\{[^}]*\}/g, ""))) offenders.push(`${rel}: tank.${m[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("direct stock movement writes say whether they move the book", { timeout: 30_000 }, () => {
    const offenders: string[] = [];
    for (const root of ROOTS) {
      for (const file of files(root)) {
        const rel = file.replace(/\\/g, "/");
        if (ALLOWED.has(rel)) continue;
        const src = readFileSync(file, "utf8");
        for (const m of src.matchAll(/\.stockMovement\.(create|createMany)\(\{[\s\S]{0,800}?\}\);/g)) {
          if (!/affectsBook\s*:/.test(m[0])) offenders.push(`${rel}: stockMovement.${m[1]}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
