import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import { toJsonPayload } from "@/lib/outbox";
import { dueSlot, type Schedule } from "./schedule";

export type Job = { name: string; schedule: Schedule; run: (now: Date) => Promise<unknown>; enabled?: () => boolean };

/**
 * ARCH-006: run every job whose slot is due and not yet taken. Claiming a
 * slot = inserting its JobRun row (createMany + skipDuplicates), so across any
 * number of worker replicas each slot runs once. A crashed run keeps its row
 * (finishedAt null) and is not retried automatically; jobs are idempotent and
 * the next slot catches up. Jobs run in platform context.
 */
export async function runDueJobs(jobs: Job[], now = new Date()): Promise<Array<{ job: string; slot: string; ok: boolean }>> {
  const ran: Array<{ job: string; slot: string; ok: boolean }> = [];
  for (const job of jobs) {
    if (job.enabled && !job.enabled()) continue;
    const slot = dueSlot(job.schedule, now);
    if (!slot) continue;
    const r = await runJobSlot(job, slot, now);
    if (r.claimed) ran.push({ job: job.name, slot, ok: r.ok });
  }
  return ran;
}

/**
 * Claim one slot and run the job in it. Also used by the console's "Run now"
 * (CON-011) with a per-minute manual slot, so a double click runs once.
 */
export async function runJobSlot(job: Job, slot: string, now = new Date()): Promise<{ claimed: boolean; ok: boolean; error?: string }> {
  const claimed = await prisma.jobRun.createMany({ data: [{ job: job.name, slot }], skipDuplicates: true });
  if (!claimed.count) return { claimed: false, ok: false };
  const started = Date.now();
  try {
    const report = await runWithContext({ mode: "platform", tenantId: null }, () => job.run(now));
    await prisma.jobRun.update({
      where: { job_slot: { job: job.name, slot } },
      data: { finishedAt: new Date(), ok: true, report: report === undefined ? undefined : toJsonPayload(report) },
    });
    logger.info({ job: job.name, slot, ms: Date.now() - started }, "job_done");
    return { claimed: true, ok: true };
  } catch (err) {
    const error = String((err as Error)?.message ?? err).slice(0, 2000);
    await prisma.jobRun.update({ where: { job_slot: { job: job.name, slot } }, data: { finishedAt: new Date(), ok: false, error } }).catch(() => undefined);
    logger.error({ err, job: job.name, slot }, "job_failed");
    return { claimed: true, ok: false, error };
  }
}
