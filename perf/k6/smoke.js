/* global __ENV, open */
/**
 * PERF-002: smoke profile. A couple of VUs walk every hot path once a few
 * seconds: health, back-office reads, KPIs from the read models, open a day,
 * tenders through the sync API. Release gate for changes to hot paths (`14` §6)
 * and the non-blocking CI job.
 *
 *   k6 run -e MANIFEST=/abs/manifest.json -e PERF_PASSWORD=... perf/k6/smoke.js
 */
import { sleep } from "k6";
import { envDuration, envNumber, parseManifest, thresholdsFor } from "./lib/config.js";
import { get, loginAll, sessionForVu } from "./lib/api.js";
import { addTenders, browse, openDay } from "./lib/station.js";
import { summaryFor } from "./lib/summary.js";

const budgets = JSON.parse(open("../budgets.json"));
const manifest = parseManifest(open(__ENV.MANIFEST || "./manifest.json"));

export const options = {
  scenarios: {
    smoke: {
      executor: "constant-vus",
      vus: envNumber("VUS", { smoke: 2, staging: 10 }),
      duration: envDuration("DURATION", { smoke: "30s", staging: "2m" }),
    },
  },
  thresholds: thresholdsFor(budgets, "smoke"),
  setupTimeout: "2m",
};

export function setup() {
  get(null, "/api/health/live", "/api/health/live", "health");
  return { sessions: loginAll(manifest) };
}

export default function smoke({ sessions }) {
  const session = sessionForVu(sessions);
  const stationId = session.stations[0];
  browse(session, stationId);
  const day = openDay(session, stationId);
  if (day && day.status === "OPEN") addTenders(session, stationId, day.id, 5);
  sleep(1);
}

export const handleSummary = summaryFor("smoke");
