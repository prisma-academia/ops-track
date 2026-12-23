import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { runOutbox } from "@/lib/outbox/run";
import { runWithContext } from "@/lib/db/tenant-context";
import { sweepIdleKiosks } from "@/lib/auth/kiosk";
import { runWebhookDeliveries } from "@/lib/webhooks/run";

export const dynamic = "force-dynamic";

/**
 * ARCH-005: deliver due outbox events (e-mails etc.). Schedule every minute
 * until the worker (ARCH-006) runs the relay continuously. Idempotent and safe
 * to run concurrently. Scheduler secret (requireCron).
 *
 * ID-004: the same minute tick unbinds station kiosks whose person went idle
 * on the server, so pushes stop reaching someone who walked away.
 */
async function run({ request }: { request: Request }) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runOutbox({ batch: 200 });
  // ARCH-014: send the webhook deliveries the drain just fanned out (and due retries).
  const webhooks = await runWebhookDeliveries({ batch: 50 });
  const kiosksUnbound = await Promise.resolve(runWithContext({ mode: "platform", tenantId: null }, () => sweepIdleKiosks())).catch(() => null);
  return NextResponse.json(report ? { ...report, webhooks, kiosksUnbound } : { error: "drain_failed" }, { status: report ? 200 : 500 });
}

export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });
export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
