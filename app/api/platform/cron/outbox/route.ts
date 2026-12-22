import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { runOutbox } from "@/lib/outbox/run";

export const dynamic = "force-dynamic";

/**
 * ARCH-005: deliver due outbox events (e-mails etc.). Schedule every minute
 * until the worker (ARCH-006) runs the relay continuously. Idempotent and safe
 * to run concurrently.
 */
export async function POST(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runOutbox({ batch: 200 });
  return NextResponse.json(report ?? { error: "drain_failed" }, { status: report ? 200 : 500 });
}

export { POST as GET };
