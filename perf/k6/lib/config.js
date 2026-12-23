/* global __ENV */
/**
 * PERF-002: shared k6 settings. Everything comes from the environment so the
 * same scripts run on a laptop, in CI and against staging:
 *
 *   BASE_URL     where to connect               (default http://localhost:3000)
 *   API_HOST     Host header for /api calls     (default api.opstrack.test; api.<APP_DOMAIN>)
 *   PROFILE      smoke | staging                (default smoke)
 *   MANIFEST     path to the seed-scale manifest (absolute, or relative to the script)
 *   PERF_PASSWORD  the PERF_SEED_PASSWORD the synthetic owners were seeded with
 *   MAX_TENANTS  cap on tenants logged in during setup (default: all in the manifest)
 *
 * Budgets live in perf/budgets.json; each entry script opens it (open() runs
 * in the init context and resolves relative to the entry script).
 */

export const PROFILE = (__ENV.PROFILE || "smoke").toLowerCase();
if (PROFILE !== "smoke" && PROFILE !== "staging") throw new Error(`PROFILE must be smoke or staging, not "${PROFILE}".`);

export const BASE_URL = (__ENV.BASE_URL || "http://localhost:3000").replace(/\/$/, "");
export const API_HOST = __ENV.API_HOST || "api.opstrack.test";
export const PASSWORD = __ENV.PERF_PASSWORD || "";
export const MAX_TENANTS = __ENV.MAX_TENANTS ? Number(__ENV.MAX_TENANTS) : Infinity;

/** A number from the environment, else the profile's default. */
export function envNumber(name, defaults) {
  const raw = __ENV[name];
  if (raw !== undefined && raw !== "") {
    const v = Number(raw);
    if (!Number.isFinite(v) || v <= 0) throw new Error(`${name} must be a positive number.`);
    return v;
  }
  return defaults[PROFILE];
}

/** A duration string ("30s", "2h") from the environment, else the profile's default. */
export function envDuration(name, defaults) {
  return __ENV[name] || defaults[PROFILE];
}

/** Seconds in a k6 duration string such as "45s", "30m", "2h" or "1h30m". */
export function durationSeconds(text) {
  let total = 0;
  const re = /(\d+(?:\.\d+)?)(h|m|s)/g;
  let m;
  while ((m = re.exec(text)) !== null) total += Number(m[1]) * (m[2] === "h" ? 3600 : m[2] === "m" ? 60 : 1);
  if (total <= 0) throw new Error(`Not a duration: "${text}" (use e.g. 45s, 30m, 2h).`);
  return total;
}

/** Thresholds for one scenario, from perf/budgets.json (already parsed by the entry script). */
export function thresholdsFor(budgets, scenario) {
  const t = budgets.scenarios && budgets.scenarios[scenario];
  if (!t) throw new Error(`perf/budgets.json has no thresholds for "${scenario}".`);
  return t;
}

/** Parse the seed-scale manifest (already opened by the entry script). */
export function parseManifest(text) {
  const m = JSON.parse(text);
  if (m.version !== 1 || !Array.isArray(m.tenants) || m.tenants.length === 0) {
    throw new Error("The manifest has no tenants. Run `npm run seed:scale -- --confirm <db> --manifest <file>` first.");
  }
  return m;
}
