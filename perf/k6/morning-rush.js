/* global __ENV, open */
/**
 * PERF-002 (`14` §6) Morning rush: every station opens its day within the
 * window (staging: 30 min) while back-office users browse.
 * Pass: p95 within the read/write SLOs, error rate < 0.1%, no pool exhaustion
 * (watch the Postgres pool metrics; k6 sees exhaustion as 5xx and timeouts).
 *
 *   k6 run -e PROFILE=staging -e MANIFEST=... -e PERF_PASSWORD=... perf/k6/morning-rush.js
 *   Knobs: WINDOW (30m), BROWSERS (6000; one k6 box tops out well below that, split across runners)
 */
import exec from "k6/execution";
import { sleep } from "k6";
import { durationSeconds, envDuration, envNumber, parseManifest, thresholdsFor } from "./lib/config.js";
import { allStations, loginAll, sessionForVu } from "./lib/api.js";
import { browse, listDays, openDay } from "./lib/station.js";
import { summaryFor } from "./lib/summary.js";

const budgets = JSON.parse(open("../budgets.json"));
const manifest = parseManifest(open(__ENV.MANIFEST || "./manifest.json"));

const stationCount = manifest.tenants.reduce((n, t) => n + t.stations.length, 0);
const span = envDuration("WINDOW", { smoke: "1m", staging: "30m" });
const windowSeconds = durationSeconds(span);
const browsersPeak = envNumber("BROWSERS", { smoke: 3, staging: 6000 });
const rampSeconds = Math.max(1, Math.round(windowSeconds * 0.2));

export const options = {
  scenarios: {
    // Every station once across the window, at an even rate.
    openers: {
      executor: "constant-arrival-rate",
      exec: "openers",
      rate: Math.max(1, Math.ceil((stationCount * 60) / windowSeconds)),
      timeUnit: "1m",
      duration: span,
      preAllocatedVUs: envNumber("OPENER_VUS", { smoke: 2, staging: 100 }),
      maxVUs: envNumber("OPENER_MAX_VUS", { smoke: 5, staging: 400 }),
    },
    browsers: {
      executor: "ramping-vus",
      exec: "browsers",
      startVUs: 0,
      stages: [
        { duration: `${rampSeconds}s`, target: browsersPeak },
        { duration: `${Math.max(1, windowSeconds - rampSeconds)}s`, target: browsersPeak },
      ],
    },
  },
  thresholds: thresholdsFor(budgets, "morning-rush"),
  setupTimeout: "10m",
};

export function setup() {
  return { sessions: loginAll(manifest) };
}

export function openers({ sessions }) {
  const stations = allStations(sessions);
  const target = stations[exec.scenario.iterationInTest % stations.length];
  openDay(target.session, target.stationId);
  listDays(target.session, target.stationId);
}

export function browsers({ sessions }) {
  const session = sessionForVu(sessions);
  browse(session, session.stations[exec.vu.iterationInScenario % session.stations.length]);
  sleep(3 + Math.random() * 5);
}

export const handleSummary = summaryFor("morning-rush");
