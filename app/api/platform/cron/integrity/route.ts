import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { runWithContext } from "@/lib/db/tenant-context";
import { runIntegrity } from "@/lib/integrity/run";

export const dynamic = "force-dynamic";

/** DM-011: run the data-integrity checks now (the worker runs them nightly). Idempotent. Scheduler secret (requireCron). */
async function run({ request }: { request: Request }) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runWithContext({ mode: "platform", tenantId: null }, () => runIntegrity());
  return NextResponse.json(report);
}

export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });
export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
