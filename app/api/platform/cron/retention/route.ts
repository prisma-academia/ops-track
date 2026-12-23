import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { runWithContext } from "@/lib/db/tenant-context";
import { purgeExpired } from "@/lib/maintenance/retention";

export const dynamic = "force-dynamic";

/** DM-013: daily retention purge (sessions, OTPs, reset tokens, login attempts, pending signups). Idempotent. Scheduler secret (requireCron). */
async function run({ request }: { request: Request }) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runWithContext({ mode: "platform", tenantId: null }, () => purgeExpired());
  return NextResponse.json(report);
}

export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });
export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
