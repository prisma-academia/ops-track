import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";
import { runJobNow } from "@/lib/ops/jobs";
import { auditOps } from "@/lib/ops/audit";

/** CON-011: run a scheduled job now (idempotent jobs; one run per minute). */
export async function POST(request: Request, { params }: { params: Promise<{ name: string }> }) {
  try {
    await requireCsrf(request);
    const { name } = await params;
    const actor = await requirePlatformActor(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
    const r = await runJobNow(name);
    await auditOps(request, actor, "ops.job.run", { type: "JobRun", id: `${name}:${r.slot}` }, { after: { ok: r.ok, error: r.error } });
    return ok(r);
  } catch (err) {
    return handleError(err);
  }
}
