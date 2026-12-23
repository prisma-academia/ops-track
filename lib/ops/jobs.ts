import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { JOBS } from "@/lib/jobs/catalog";
import { runJobSlot, type Job } from "@/lib/jobs/runner";
import { describeSchedule, dueSlot, nextSlotAt } from "@/lib/jobs/schedule";

/**
 * CON-011: what the worker runs, when it last ran and when it runs next.
 * A run with no finish time after STUCK_MS is shown as "stuck" (the worker
 * crashed mid-run; the next slot catches up because jobs are idempotent).
 */
const STUCK_MS = 2 * 60 * 60_000;

export type JobStatus = "ok" | "failed" | "running" | "stuck" | "never" | "off";

export async function jobsOverview(now = new Date(), jobs: Job[] = JOBS) {
  const names = jobs.map((j) => j.name);
  const recent = await prisma.jobRun.findMany({ where: { job: { in: names } }, orderBy: { startedAt: "desc" }, take: names.length * 20 });
  return jobs.map((job) => {
    const runs = recent.filter((r) => r.job === job.name);
    const last = runs[0] ?? null;
    const lastOk = runs.find((r) => r.ok === true) ?? null;
    const enabled = !job.enabled || job.enabled();
    const slot = dueSlot(job.schedule, now);
    const dueNow = enabled && !!slot && !runs.some((r) => r.slot === slot);
    let status: JobStatus = "never";
    if (!enabled) status = "off";
    else if (last && !last.finishedAt) status = now.getTime() - last.startedAt.getTime() > STUCK_MS ? "stuck" : "running";
    else if (last) status = last.ok ? "ok" : "failed";
    return {
      name: job.name,
      schedule: describeSchedule(job.schedule),
      enabled,
      status,
      dueNow,
      nextRunAt: enabled ? (dueNow ? now : nextSlotAt(job.schedule, now)).toISOString() : null,
      lastRun: last
        ? { slot: last.slot, startedAt: last.startedAt.toISOString(), finishedAt: last.finishedAt?.toISOString() ?? null, ok: last.ok, error: last.error, report: last.report }
        : null,
      lastSuccessAt: lastOk?.finishedAt?.toISOString() ?? null,
      failuresInRecent: runs.filter((r) => r.ok === false).length,
    };
  });
}

/**
 * Run a job now, outside its schedule. The slot is per minute, so a double
 * click (or two staff at once) runs it once. Jobs are idempotent, so an
 * extra run never double-bills or double-sends.
 */
export async function runJobNow(name: string, now = new Date(), jobs: Job[] = JOBS) {
  const job = jobs.find((j) => j.name === name);
  if (!job) throw new DomainError(404, "job_not_found", "There is no such scheduled job.");
  if (job.enabled && !job.enabled()) throw new DomainError(409, "job_disabled", "This job is switched off in this deployment.");
  const slot = `manual:${now.toISOString().slice(0, 16)}`;
  const r = await runJobSlot(job, slot, now);
  if (!r.claimed) throw new DomainError(409, "job_already_running", "This job was started less than a minute ago.");
  return { job: name, slot, ok: r.ok, error: r.error ?? null };
}
