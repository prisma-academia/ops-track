import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { runWithContext } from "@/lib/db/tenant-context";
import { purgeExpired } from "@/lib/maintenance/retention";

export const dynamic = "force-dynamic";

/** DM-013: daily retention purge (sessions, OTPs, reset tokens, login attempts, pending signups). Idempotent. */
export async function POST(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runWithContext({ mode: "platform", tenantId: null }, () => purgeExpired());
  return NextResponse.json(report);
}

export { POST as GET };
