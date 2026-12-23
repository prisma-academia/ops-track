/* global __ENV, open */
/**
 * PERF-002 (`14` §6) Day-close burst: every station submits its day inside
 * the window (staging: 2 h, 20:00-22:00 WAT) with TENDERS tenders each, sent
 * the way the Station App does it: sync batches of up to 50, a receipt-photo
 * ticket, then start_close + submit.
 * Pass: sync batch p95 < 800 ms, errors < 0.5%. Outbox lag (< 2 min) is read
 * from the worker's metrics, not from k6.
 *
 * Run morning-rush (or smoke) first so today's days are open; a day already
 * submitted is skipped. Submissions the day rules refuse (no closing dips on
 * synthetic tanks) are counted in sync_outcomes{status:rejected}, not failed.
 *
 *   k6 run -e PROFILE=staging -e MANIFEST=... -e PERF_PASSWORD=... perf/k6/day-close-burst.js
 *   Knobs: WINDOW (2h), TENDERS (40)
 */
import exec from "k6/execution";
import http from "k6/http";
import { durationSeconds, envDuration, envNumber, parseManifest, thresholdsFor } from "./lib/config.js";
import { allStations, loginAll, post } from "./lib/api.js";
import { addTenders, closeDay, openDay } from "./lib/station.js";
import { summaryFor } from "./lib/summary.js";

const budgets = JSON.parse(open("../budgets.json"));
const manifest = parseManifest(open(__ENV.MANIFEST || "./manifest.json"));

const stationCount = manifest.tenants.reduce((n, t) => n + t.stations.length, 0);
const span = envDuration("WINDOW", { smoke: "1m", staging: "2h" });
const tenders = envNumber("TENDERS", { smoke: 10, staging: 40 });

export const options = {
  scenarios: {
    closers: {
      executor: "constant-arrival-rate",
      exec: "closers",
      rate: Math.max(1, Math.ceil((stationCount * 60) / durationSeconds(span))),
      timeUnit: "1m",
      duration: span,
      preAllocatedVUs: envNumber("VUS", { smoke: 2, staging: 100 }),
      maxVUs: envNumber("MAX_VUS", { smoke: 5, staging: 500 }),
    },
  },
  thresholds: thresholdsFor(budgets, "day-close-burst"),
  setupTimeout: "10m",
};

export function setup() {
  return { sessions: loginAll(manifest) };
}

export function closers({ sessions }) {
  const stations = allStations(sessions);
  const target = stations[exec.scenario.iterationInTest % stations.length];
  const day = openDay(target.session, target.stationId);
  if (!day || day.status !== "OPEN") return;
  addTenders(target.session, target.stationId, day.id, tenders);
  // Photo evidence: the upload ticket (503 when the environment has no object storage).
  post(target.session, "/api/tenant/upload/signature", { contentType: "image/webp" }, "/api/tenant/upload/signature", "write", {
    responseCallback: http.expectedStatuses(200, 503),
  });
  closeDay(target.session, day);
}

export const handleSummary = summaryFor("day-close-burst");
