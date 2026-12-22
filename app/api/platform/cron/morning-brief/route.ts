import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { runWithContext } from "@/lib/db/tenant-context";
import { generateAllBriefs } from "@/lib/ai/brief/generate";
import { previousLocalDate } from "@/lib/ai/brief/facts";
import { runOutbox } from "@/lib/outbox/run";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** AX-1: yesterday's morning brief for every active tenant (idempotent per tenant+day), then deliver e-mails. */
export async function POST(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  const report = await runWithContext({ mode: "platform", tenantId: null }, () => generateAllBriefs(previousLocalDate(new Date())));
  const outbox = await runOutbox({ batch: 500 });
  return NextResponse.json({ ...report, outbox });
}

export { POST as GET };
