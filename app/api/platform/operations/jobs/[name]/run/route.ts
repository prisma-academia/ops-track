import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { runJobNow } from "@/lib/ops/jobs";
import { auditOps } from "@/lib/ops/audit";

/** CON-011: run a scheduled job now (idempotent jobs; one run per minute). */
export const POST = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_SETTINGS_WRITE.key },
  handler: async ({ request, actor, params }) => {
    const name = params.name;
    const r = await runJobNow(name);
    await auditOps(request, actor, "ops.job.run", { type: "JobRun", id: `${name}:${r.slot}` }, { after: { ok: r.ok, error: r.error } });
    return r;
  },
});
