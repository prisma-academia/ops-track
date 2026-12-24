import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { runWithContext } from "@/lib/db/tenant-context";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { runBillingCycle } from "@/lib/billing/jobs";
import { runOutbox } from "@/lib/outbox/run";

export const dynamic = "force-dynamic";

/**
 * BIL-008: daily billing cycle (renewals T-7, credit auto-settle, state
 * transitions, trial reminders, re-issue of expired transfers). Idempotent:
 * safe to run hourly. Schedule: daily 06:00 WAT (05:00 UTC) or more often.
 * Moves to the worker (BullMQ repeatable job) with ARCH-006.
 * The scheduler's bearer secret (requireCron) is the auth; the answer is the
 * report as is, not the envelope.
 */
async function run({ request }: { request: Request }) {
  const denied = requireCron(request);
  if (denied) return denied;
  if (!selfServeBillingEnabled()) return NextResponse.json({ skipped: "self_serve_billing_off" });
  const report = await runWithContext({ mode: "platform", tenantId: null }, () => runBillingCycle());
  // Send the notices the cycle just queued (the outbox cron retries failures).
  const outbox = await runOutbox({ batch: 500 });
  return NextResponse.json({ ...report, outbox });
}

export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });
export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
