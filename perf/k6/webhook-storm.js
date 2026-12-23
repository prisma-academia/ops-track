/* global __ENV, __VU, __ITER, open */
/**
 * PERF-002 (`14` §6) Webhook storm: RATE signed Yusr events per second
 * (staging: 200/s for 2 min), one in ten a resend of an event already sent.
 * The events reference no real invoice, so the app stores and acknowledges
 * them (ignored_unknown_reference): this measures intake and dedupe, not
 * crediting. Pass: every event answered 200, p95 < 600 ms; afterwards
 * `webhook_events` holds exactly one row per distinct id.
 *
 *   k6 run -e PROFILE=staging -e YUSR_WEBHOOK_SECRET=... perf/k6/webhook-storm.js
 *   Needs the same YUSR_WEBHOOK_SECRET as the app. Knobs: RATE (200), DURATION (2m), DUPLICATES (0.1)
 */
import crypto from "k6/crypto";
import { check, fail } from "k6";
import { envDuration, envNumber, thresholdsFor } from "./lib/config.js";
import { postRaw } from "./lib/api.js";
import { summaryFor } from "./lib/summary.js";
import { Counter } from "k6/metrics";

const budgets = JSON.parse(open("../budgets.json"));
const SECRET = __ENV.YUSR_WEBHOOK_SECRET || "";
const DUPLICATES = __ENV.DUPLICATES ? Number(__ENV.DUPLICATES) : 0.1;
const RUN = Date.now().toString(36);

const sent = new Counter("webhook_events_sent");
const resent = new Counter("webhook_events_resent");

export const options = {
  scenarios: {
    storm: {
      executor: "constant-arrival-rate",
      rate: envNumber("RATE", { smoke: 5, staging: 200 }),
      timeUnit: "1s",
      duration: envDuration("DURATION", { smoke: "20s", staging: "2m" }),
      preAllocatedVUs: envNumber("VUS", { smoke: 2, staging: 100 }),
      maxVUs: envNumber("MAX_VUS", { smoke: 10, staging: 400 }),
    },
  },
  thresholds: thresholdsFor(budgets, "webhook-storm"),
};

export function setup() {
  if (!SECRET) fail("Set YUSR_WEBHOOK_SECRET to the app's webhook secret.");
}

let last = null;

function event(id) {
  return JSON.stringify({
    id,
    type: "transaction.paid",
    created_at: new Date().toISOString(),
    mode: "test",
    data: {
      transaction: {
        id: `txn_${id}`,
        object: "transaction",
        mode: "test",
        status: "paid",
        amount: 2500000,
        amount_received: 2500000,
        fee: 0,
        fee_bearer: "merchant",
        net_amount: 2500000,
        currency: "NGN",
        reference: `perf-unknown-${id}`,
        customer: { name: "Synthetic Payer", email: "payer@example.com" },
        paid_at: new Date().toISOString(),
      },
    },
  });
}

export default function storm() {
  const resend = last !== null && Math.random() < DUPLICATES;
  const body = resend ? last : event(`evt_k6_${RUN}_${__VU}_${__ITER}`);
  const ts = Math.floor(Date.now() / 1000).toString();
  const signature = crypto.hmac("sha256", SECRET, `${ts}.${body}`, "hex");
  const res = postRaw("/api/webhooks/yusr", body, { "x-yusr-signature": `v1=${signature}`, "x-yusr-timestamp": ts }, "/api/webhooks/yusr", "webhook");
  check(res, { "webhook 200": (r) => r.status === 200 });
  (resend ? resent : sent).add(1);
  last = body;
}

export const handleSummary = summaryFor("webhook-storm");
