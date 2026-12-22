import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { runWithContext } from "@/lib/db/tenant-context";
import { runIntegrity } from "@/lib/integrity/run";

export const dynamic = "force-dynamic";

/** DM-011: run the data-integrity checks now (the worker runs them nightly). Idempotent. */
export async function POST(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runWithContext({ mode: "platform", tenantId: null }, () => runIntegrity());
  return NextResponse.json(report);
}

export { POST as GET };
