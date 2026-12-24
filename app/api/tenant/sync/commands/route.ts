import { defineRoute } from "@/lib/api/define-route";
import { runSyncBatch, SyncBatchInput } from "@/lib/sync/commands";

/**
 * ARCH-009: an offline device's queued commands, in order. Each comes back
 * with its own result (applied, duplicate, conflict, rejected); a resend of a
 * command id returns the stored result. Permissions are checked per command.
 */
export const POST = defineRoute({
  auth: { kind: "tenant", module: "STATION" },
  body: SyncBatchInput,
  handler: async ({ actor, body, meta }) => runSyncBatch(actor, body, meta),
});
