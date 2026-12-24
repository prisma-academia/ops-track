/* global __ENV, open */
/**
 * PERF-002 (`14` §6) Exec dashboards: EXECS concurrent executives (staging:
 * 500) reading the Command Center data, which comes from the DM-008 read
 * models. Pass: read p95 < 300 ms.
 *
 *   k6 run -e PROFILE=staging -e MANIFEST=... -e PERF_PASSWORD=... perf/k6/exec-dashboards.js
 *   Knobs: EXECS (500), DURATION (10m)
 */
import { sleep } from "k6";
import { envDuration, envNumber, parseManifest, thresholdsFor } from "./lib/config.js";
import { get, isoDaysAgo, loginAll, sessionForVu } from "./lib/api.js";
import { summaryFor } from "./lib/summary.js";

const budgets = JSON.parse(open("../budgets.json"));
const manifest = parseManifest(open(__ENV.MANIFEST || "./manifest.json"));

export const options = {
  scenarios: {
    execs: {
      executor: "constant-vus",
      vus: envNumber("EXECS", { smoke: 3, staging: 500 }),
      duration: envDuration("DURATION", { smoke: "30s", staging: "10m" }),
    },
  },
  thresholds: thresholdsFor(budgets, "exec-dashboards"),
  setupTimeout: "10m",
};

export function setup() {
  return { sessions: loginAll(manifest) };
}

export default function execs({ sessions }) {
  const session = sessionForVu(sessions);
  const to = isoDaysAgo(0);
  get(session, `/api/tenant/kpis?from=${isoDaysAgo(29)}&to=${to}`, "/api/tenant/kpis [30d]", "read");
  get(session, `/api/tenant/kpis?from=${isoDaysAgo(89)}&to=${to}`, "/api/tenant/kpis [90d]", "read");
  const stationId = session.stations[Math.floor(Math.random() * session.stations.length)];
  get(session, `/api/tenant/kpis?from=${isoDaysAgo(6)}&to=${to}&stationId=${stationId}`, "/api/tenant/kpis [station 7d]", "read");
  get(session, "/api/tenant/stations/stats", "/api/tenant/stations/stats", "read");
  sleep(2 + Math.random() * 3);
}

export const handleSummary = summaryFor("exec-dashboards");
