import { prisma } from "@/lib/db/client";
import { purgeExpiredRetainedInvoices, purgeTenant } from "@/lib/db/repositories/tenant-deletion";
import { sendEmail } from "@/lib/email/send";
import { platformNoticeEmail } from "@/lib/email/templates";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { logger } from "@/lib/logger";
import { invalidateTenantAccess } from "@/lib/billing/access";
import { deleteObject, s3Configured } from "@/lib/storage/s3";
import { invalidateTenant } from "./gate-cache";
import { getRetentionPolicy } from "@/lib/platform/dsr-retention-policy";
import { getComplianceSettings, hardDeleteActive } from "@/lib/platform/settings-compliance";

/**
 * TEN-004: carrying out a scheduled workspace deletion (L1: PENDING_DELETION
 * → deleted). A workspace gets here by the owner's "Delete my workspace"
 * (BIL-011) or the console's four-eyes schedule_deletion (CON-003); either
 * way `deletionDueAt` ends the 30-day cooling-off and the T-7 / T-1 warnings
 * (BIL-013) have gone out.
 *
 * The daily job `tenant-deletion` takes workspaces past `deletionDueAt`:
 *   - claims a TenantDeletion row (RUNNING) so a second worker skips it and
 *     the console refuses cancel_deletion (409 deletion_in_progress),
 *   - purges in one transaction (lib/db/repositories/tenant-deletion.ts):
 *     issued invoices kept as anonymised records, everything else removed,
 *   - deletes the stored export archives, then marks the row COMPLETED,
 *   - e-mails the former owners that the workspace is closed (best effort:
 *     their addresses are read before the purge and not kept anywhere),
 *   - removes retained invoices whose retention period has ended.
 * A failure rolls the purge back and marks the row FAILED with the error; it
 * is retried on the next runs up to MAX_ATTEMPTS, then waits for a person
 * (console: Security & audit → Workspace deletions → Retry).
 *
 * Off until a console owner switches it on (Settings → Compliance, Q13: once
 * counsel has confirmed retention and a restore drill passed; both dates are
 * required). TENANT_HARD_DELETE on the server still overrides: "off" stops
 * it, "on" keeps the older per-environment switch. Worker-safe: no next/*
 * imports.
 */
export const MAX_ATTEMPTS = 3;
const STUCK_AFTER_MS = 2 * 60 * 60_000;
const BATCH = 5;
const SYSTEM_ACTOR = "system:tenant-deletion";

/** Q13: whether deletions are carried out (console setting, with the server override). */
export async function hardDeleteEnabled(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  return hardDeleteActive(env);
}

/** cancel_deletion and restore must not race a purge that already started. */
export async function assertDeletionNotRunning(tenantId: string, now = new Date()) {
  const d = await prisma.tenantDeletion.findUnique({ where: { tenantId }, select: { status: true, startedAt: true } });
  if (d?.status === "RUNNING" && now.getTime() - d.startedAt.getTime() < STUCK_AFTER_MS) {
    throw new DomainError(409, "deletion_in_progress", "The workspace is being deleted right now and can no longer be restored.");
  }
}

type Claim = { id: string; attempts: number } | null;

async function claim(tenant: { id: string; slug: string; name: string; deletionDueAt: Date | null; statusReason: string | null }, now: Date): Promise<Claim> {
  const existing = await prisma.tenantDeletion.findUnique({ where: { tenantId: tenant.id } });
  const summary = { name: tenant.name, deletionDueAt: tenant.deletionDueAt?.toISOString() ?? null, reason: tenant.statusReason };
  if (!existing) {
    try {
      const row = await prisma.tenantDeletion.create({ data: { tenantId: tenant.id, slug: tenant.slug, status: "RUNNING", attempts: 1, startedAt: now, summary } });
      return { id: row.id, attempts: 1 };
    } catch {
      return null; // another worker created it first
    }
  }
  if (existing.status === "RUNNING" && now.getTime() - existing.startedAt.getTime() < STUCK_AFTER_MS) return null;
  if (existing.status === "FAILED" && existing.attempts >= MAX_ATTEMPTS) return null;
  // Conditional update: only one worker moves the row back to RUNNING.
  const { count } = await prisma.tenantDeletion.updateMany({
    where: { id: existing.id, status: existing.status, startedAt: existing.startedAt },
    data: { status: "RUNNING", attempts: { increment: 1 }, startedAt: now, error: null, summary },
  });
  return count ? { id: existing.id, attempts: existing.attempts + 1 } : null;
}

export async function deleteDueTenants(now = new Date()) {
  const due = await prisma.tenant.findMany({
    where: { status: "PENDING_DELETION", deletionDueAt: { lte: now } },
    select: { id: true, slug: true, name: true, deletionDueAt: true, statusReason: true },
    orderBy: { deletionDueAt: "asc" },
    take: BATCH,
  });
  const report = { due: due.length, deleted: 0, failed: 0, skipped: 0, closedNoticesSent: 0, retainedInvoicesPurged: 0 };
  // Q4: buyer name and TIN stay on kept invoices only if the console policy says tax rules need them.
  const buyer = due.length ? { keepBuyerIdentity: (await getRetentionPolicy()).keepBuyerIdentityOnRetainedInvoices } : { keepBuyerIdentity: false };
  // Q13: how long the kept invoices stay (console setting, 6 years by default).
  const retentionYears = due.length ? (await getComplianceSettings()).retention.recordYears : undefined;
  for (const t of due) {
    const c = await claim(t, now);
    if (!c) {
      report.skipped++;
      continue;
    }
    try {
      // Read before the purge: once it commits, the owners' rows are gone.
      const owners = await prisma.tenantUser.findMany({ where: { tenantId: t.id, isOwner: true, status: "ACTIVE" }, select: { email: true, firstName: true } });
      const r = await purgeTenant(t.id, now, buyer, retentionYears);
      if (!r.deleted) {
        // Cancelled or restored meanwhile: nothing was removed.
        await prisma.tenantDeletion.delete({ where: { id: c.id } });
        report.skipped++;
        continue;
      }
      let objectsFailed = 0;
      if (s3Configured()) {
        for (const key of r.exportKeys) {
          try {
            await deleteObject(key, "private");
          } catch (err) {
            objectsFailed++;
            logger.warn({ err, tenantId: t.id }, "tenant_deletion_object_failed");
          }
        }
      }
      await prisma.tenantDeletion.update({
        where: { id: c.id },
        data: { status: "COMPLETED", completedAt: new Date(), retainedInvoices: r.retainedInvoices, summary: { name: t.name, deletionDueAt: t.deletionDueAt?.toISOString() ?? null, reason: t.statusReason, exportArchives: r.exportKeys.length, exportArchivesNotDeleted: objectsFailed } },
      });
      await invalidateTenant(t.id);
      await invalidateTenantAccess(t.id);
      await audit({ actorType: "SYSTEM", actorId: SYSTEM_ACTOR, tenantId: t.id, action: "tenant.deleted", targetType: "Tenant", targetId: t.id, after: { slug: t.slug, retainedInvoices: r.retainedInvoices, buyerIdentityKept: buyer.keepBuyerIdentity } });
      report.deleted++;
      report.closedNoticesSent += await sendWorkspaceClosedNotices(t.name, owners, buyer.keepBuyerIdentity);
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 1000) : String(err);
      logger.error({ err, tenantId: t.id, attempt: c.attempts }, "tenant_deletion_failed");
      await prisma.tenantDeletion.update({ where: { id: c.id }, data: { status: "FAILED", error: message } });
      report.failed++;
    }
  }
  try {
    report.retainedInvoicesPurged = await purgeExpiredRetainedInvoices(now);
  } catch (err) {
    logger.error({ err }, "retained_invoice_purge_failed");
  }
  return report;
}

/** TEN-004: "your workspace is closed" to each former owner. A failed send is logged, never retried (the data is gone). */
export function workspaceClosedEmail(workspaceName: string, name: string | null, keepBuyerIdentity = false) {
  return {
    subject: `${workspaceName} has been deleted`,
    html: platformNoticeEmail({
      title: "Your workspace has been deleted",
      name,
      paragraphs: [
        `The workspace ${workspaceName} was deleted today, at the end of its 30-day cooling-off period. Its data has been removed and cannot be restored.`,
        keepBuyerIdentity
          ? "Issued invoices are kept, with the business name and tax ID the tax rules require, for as long as those rules require. Nothing else is kept."
          : "Issued invoices are kept, without your name, for as long as the tax rules require. Nothing else is kept.",
        "If you did not expect this, contact OpsTrack support.",
      ],
    }),
  };
}

async function sendWorkspaceClosedNotices(workspaceName: string, owners: ReadonlyArray<{ email: string; firstName: string | null }>, keepBuyerIdentity: boolean): Promise<number> {
  let sent = 0;
  for (const o of owners) {
    try {
      const m = workspaceClosedEmail(workspaceName, o.firstName, keepBuyerIdentity);
      await sendEmail({ to: o.email, subject: m.subject, html: m.html });
      sent++;
    } catch (err) {
      logger.warn({ err }, "workspace_closed_notice_failed");
    }
  }
  return sent;
}

/** Console: workspaces waiting for deletion and what the job did. */
export async function listDeletions(now = new Date()) {
  const [waiting, runs] = await Promise.all([
    prisma.tenant.findMany({ where: { status: "PENDING_DELETION" }, select: { id: true, name: true, slug: true, deletionDueAt: true, statusReason: true }, orderBy: { deletionDueAt: "asc" }, take: 200 }),
    prisma.tenantDeletion.findMany({ orderBy: { startedAt: "desc" }, take: 100 }),
  ]);
  const runByTenant = new Map(runs.map((r) => [r.tenantId, r]));
  return {
    enabled: await hardDeleteEnabled(),
    waiting: waiting.map((t) => {
      const run = runByTenant.get(t.id);
      return {
        tenantId: t.id,
        name: t.name,
        slug: t.slug,
        deletionDueAt: t.deletionDueAt?.toISOString() ?? null,
        due: !!t.deletionDueAt && t.deletionDueAt <= now,
        reason: t.statusReason,
        lastRun: run ? { status: run.status, attempts: run.attempts, error: run.error, startedAt: run.startedAt.toISOString() } : null,
      };
    }),
    runs: runs.map((r) => ({
      id: r.id,
      tenantId: r.tenantId,
      slug: r.slug,
      status: r.status,
      attempts: r.attempts,
      startedAt: r.startedAt.toISOString(),
      completedAt: r.completedAt?.toISOString() ?? null,
      error: r.error,
      retainedInvoices: r.retainedInvoices,
      maxAttemptsReached: r.status === "FAILED" && r.attempts >= MAX_ATTEMPTS,
    })),
  };
}

/** Console: let the job try a failed deletion again (attempts start over). */
export async function retryDeletion(tenantId: string) {
  const d = await prisma.tenantDeletion.findUnique({ where: { tenantId } });
  if (!d || d.status !== "FAILED") throw new DomainError(409, "invalid_transition", "Only a failed deletion can be retried.");
  await prisma.tenantDeletion.update({ where: { id: d.id }, data: { attempts: 0, error: null } });
  return { tenantId, status: "FAILED" as const, attempts: 0 };
}
