/* global __ENV, open */
/**
 * PERF-002 (`14` §6) Soak: about 30% of peak for 8 hours, a mix of browsing
 * and tenders. Pass: stable latency (p95 within budget for the whole run) and
 * no memory growth > 10% (watch the container's RSS; k6 can't see it).
 *
 *   k6 run -e PROFILE=staging -e MANIFEST=... -e PERF_PASSWORD=... perf/k6/soak.js
 *   Knobs: VUS (300 = ~30% of the morning-rush browsers on one runner), DURATION (8h)
 */
import { sleep } from "k6";
import { envDuration, envNumber, parseManifest, thresholdsFor } from "./lib/config.js";
import { loginAll, sessionForVu } from "./lib/api.js";
import { addTenders, browse, openDay } from "./lib/station.js";
import { summaryFor } from "./lib/summary.js";

const budgets = JSON.parse(open("../budgets.json"));
const manifest = parseManifest(open(__ENV.MANIFEST || "./manifest.json"));

export const options = {
  scenarios: {
    soak: {
      executor: "constant-vus",
      vus: envNumber("VUS", { smoke: 2, staging: 300 }),
      duration: envDuration("DURATION", { smoke: "1m", staging: "8h" }),
    },
  },
  thresholds: thresholdsFor(budgets, "soak"),
  setupTimeout: "10m",
};

export function setup() {
  return { sessions: loginAll(manifest) };
}

export default function soak({ sessions }) {
  const session = sessionForVu(sessions);
  const stationId = session.stations[Math.floor(Math.random() * session.stations.length)];
  if (Math.random() < 0.8) {
    browse(session, stationId);
  } else {
    const day = openDay(session, stationId);
    if (day && day.status === "OPEN") addTenders(session, stationId, day.id, 3);
  }
  sleep(5 + Math.random() * 10);
}

export const handleSummary = summaryFor("soak");
