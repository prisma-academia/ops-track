import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { expireSubscriptions } from "@/lib/billing/legacy-trial-jobs";

/**
 * Vercel Cron: 0 7 * * *  (daily at 07:00 UTC)
 * Marks expired subscriptions and alerts platform admin. Does NOT auto-suspend tenants.
 * Scheduler secret (requireCron); the answer is the report, not the envelope.
 */
async function run({ request }: { request: Request }) {
  const denied = requireCron(request);
  if (denied) return denied;
  // BIL-008: with self-serve billing on, /api/platform/cron/billing owns the lifecycle.
  if (selfServeBillingEnabled()) return NextResponse.json({ skipped: "self_serve_billing" });
  return NextResponse.json(await expireSubscriptions());
}

export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
// Schedulers may call with POST; same handler.
export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });
