import { requireCron } from "@/lib/api/cron-auth";
import { defineRoute } from "@/lib/api/define-route";
import { runWithContext } from "@/lib/db/tenant-context";
import { runBroadcasts } from "@/lib/comms/broadcast-sender";

export const dynamic = "force-dynamic";

/**
 * CON-006: run the broadcast queue once (start due campaigns, send the next
 * throttled batch), for deployments without the worker. Schedule every
 * minute. Safe to overlap with the worker: each message is claimed before it
 * is sent. Authenticated by the cron secret, not a session.
 */
const run = async ({ request }: { request: Request }) => {
  const denied = requireCron(request);
  if (denied) return denied;
  return runWithContext({ mode: "platform", tenantId: null }, () => runBroadcasts(new Date()));
};

export const POST = defineRoute({ auth: { kind: "public" }, csrf: false, idempotent: false, handler: run });

/** Same as POST, for schedulers that can only send GET. */
export const GET = defineRoute({ auth: { kind: "public" }, handler: run });
