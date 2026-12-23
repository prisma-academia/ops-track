import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { warnTrials } from "@/lib/billing/legacy-trial-jobs";

/**
 * Vercel Cron: 0 8 * * *  (daily at 08:00 UTC)
 * Sends warning emails at 5-day and 1-day marks before trial expiry.
 * Scheduler secret (requireCron); the answer is the report, not the envelope.
 */
async function run({ request }: { request: Request }) {
  const denied = requireCron(request);
  if (denied) return denied;
  // BIL-008: with self-serve billing on, /api/platform/cron/billing owns the lifecycle.
  if (selfServeBillingEnabled()) return NextResponse.json({ skipped: "self_serve_billing" });
  return NextResponse.json(await warnTrials());
}

export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
// Schedulers may call with POST; same handler.
export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });
