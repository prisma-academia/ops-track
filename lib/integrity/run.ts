import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";
import { logger } from "@/lib/logger";
import { reportError } from "@/lib/observability/glitchtip";
import { COMPOSITE_TENANT_FKS } from "@/lib/db/rls-contexts";
import { validatedCompositeFks } from "@/lib/db/tenant-walls";
import { defaultChecks, type Check } from "./checks";
import type { TenantRef } from "./tenant-refs.generated";

/** ARCH-012: the relations a validated composite tenant FK covers. A catalogue read that fails covers nothing (scan everything). */
async function coveredByCompositeFk(): Promise<(ref: TenantRef) => boolean> {
  let validated: Set<string>;
  try {
    validated = await validatedCompositeFks();
  } catch (e) {
    logger.warn({ err: e instanceof Error ? e.message : String(e) }, "integrity composite fk lookup failed");
    return () => false;
  }
  const covered = new Set(COMPOSITE_TENANT_FKS.filter((f) => validated.has(f.constraint)).map((f) => `${f.table}.${f.column}`));
  return (ref) => covered.has(`${ref.table}.${ref.column}`);
}

/**
 * DM-011: run every integrity check, record findings, and resolve the ones a
 * check no longer sees. New critical findings raise one error report (alerting
 * goes through GlitchTip rules). A failing check is reported and skipped; its
 * open findings stay open. Runs in platform context (job runner / cron route).
 */
export async function runIntegrity(now: Date = new Date(), only?: Check[]) {
  const checks = only ?? defaultChecks(await coveredByCompositeFk());
  const tenantIds = (await prisma.tenant.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } })).map((t) => t.id);
  const report = { checks: 0, failed: [] as string[], found: 0, newFindings: 0, resolved: 0, open: 0, newCriticalRules: [] as string[] };
  const newCritical = new Set<string>();

  for (const check of checks) {
    let found;
    try {
      found = await check.run({ tenantIds, now });
    } catch (e) {
      report.failed.push(check.rule);
      logger.warn({ rule: check.rule, err: e instanceof Error ? e.message : String(e) }, "integrity check failed");
      void reportError(e, { path: `job:integrity:${check.rule}`, method: "JOB", routeType: "route" });
      continue;
    }
    report.checks++;
    report.found += found.length;
    const seen: string[] = [];
    for (const f of found) {
      const key = { rule: check.rule, subjectType: f.subjectType, subjectId: f.subjectId };
      const prev = await prisma.integrityFinding.findUnique({ where: { rule_subjectType_subjectId: key }, select: { resolvedAt: true } });
      const detail = f.detail as Prisma.InputJsonValue | undefined;
      const row = await prisma.integrityFinding.upsert({
        where: { rule_subjectType_subjectId: key },
        create: { ...key, severity: check.severity, tenantId: f.tenantId, detail, firstSeenAt: now, lastSeenAt: now },
        update: { severity: check.severity, tenantId: f.tenantId, detail, lastSeenAt: now, resolvedAt: null },
        select: { id: true },
      });
      seen.push(row.id);
      if (!prev || prev.resolvedAt) {
        report.newFindings++;
        if (check.severity === "critical") newCritical.add(check.rule);
      }
    }
    const fixed = await prisma.integrityFinding.updateMany({
      where: { rule: check.rule, resolvedAt: null, id: { notIn: seen } },
      data: { resolvedAt: now },
    });
    report.resolved += fixed.count;
  }

  // A rule that no longer exists (a relation removed from the schema) cannot be seen again.
  if (!only && report.failed.length === 0) {
    const gone = await prisma.integrityFinding.updateMany({
      where: { resolvedAt: null, rule: { notIn: checks.map((c) => c.rule) } },
      data: { resolvedAt: now },
    });
    report.resolved += gone.count;
  }

  report.open = await prisma.integrityFinding.count({ where: { resolvedAt: null } });
  report.newCriticalRules = [...newCritical];
  if (newCritical.size) {
    void reportError(new Error(`Data integrity: new critical findings (${report.newCriticalRules.join(", ")})`), {
      path: "job:integrity",
      method: "JOB",
      routeType: "route",
    });
  }
  return report;
}
