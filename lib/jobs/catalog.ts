import { selfServeBillingEnabled } from "@/lib/billing/access";
import { runBillingCycle } from "@/lib/billing/jobs";
import { purgeExpired } from "@/lib/maintenance/retention";
import { retryPendingWebhooks } from "@/lib/billing/webhook-retry";
import type { Job } from "./runner";
import { generateAllBriefs } from "@/lib/ai/brief/generate";
import { previousLocalDate } from "@/lib/ai/brief/facts";
import { runIntegrity } from "@/lib/integrity/run";
import { runComplianceAlerts } from "@/lib/fleet/compliance";
import { autoLockDays } from "@/lib/station/day";
import { announceEffectivePrices } from "@/lib/pricing/segments";
import { flagOverdueLodgements } from "@/lib/station/cash";
import { archiveLongSuspended } from "@/lib/tenant/lifecycle";
import { escalateOverdue } from "@/lib/exceptions/service";
import { rebuildKpis } from "@/lib/read-models/kpi";
import { rebuildOrderPnl, refreshOrderPnl } from "@/lib/read-models/order-pnl";
import { rebuildAgeing } from "@/lib/read-models/ageing";
import { draftCycleInvoices, markOverdueInvoices } from "@/lib/commercial/invoicing";
import { runCollections } from "@/lib/commercial/collections";
import { applyAllWalletCredit } from "@/lib/commercial/client-credit";
import { retryFailedEInvoices, syncEInvoices } from "@/lib/tax/einvoice/service";
import { backupCheckConfigured, dokployBackupCheckConfigured, runBackupFreshnessCheck, runDokployBackupCheck } from "@/lib/ops/backups";
import { runBroadcasts } from "@/lib/comms/broadcast-sender";
import { sendDeletionWarnings } from "@/lib/billing/follow-ups";
import { runQueuedExports } from "@/lib/tenant/export";
import { runQueuedDsrExports } from "@/lib/platform/dsr-export";
import { deleteDueTenants, hardDeleteEnabled } from "@/lib/tenant/deletion";
import { runSupportAlerts } from "@/lib/platform/support-alerts";
import { runPartitionMaintenance } from "@/lib/maintenance/partitions";
import { refreshAllTankForecasts } from "@/lib/inventory/forecast";
import { runLitreTestDueAlerts } from "@/lib/station/litre-tests";
import { purgeWebhookLog } from "@/lib/webhooks/deliver";
import { syncAllParties } from "@/lib/parties/sync";
import { runOfferExpiryReminders } from "@/lib/fleet/transporter-portal/offer-alerts";
import { runFleetAlerts } from "@/lib/fleet/fleet-alerts";
import { flagOverduePosSettlements } from "@/lib/finance/pos-terminals";
import { expireStaleApprovals } from "@/lib/commercial/fill-approval";
import { restoreDrillCheckConfigured, runRestoreDrillCheck } from "@/lib/ops/restore-drill";
import { reviewPromises } from "@/lib/finance/collection-notes";
import { sendDueAccountingExports } from "@/lib/finance/export-schedule";
import { drainOpsAlertQueue, opsAlertsConfigured } from "@/lib/ops/alerts";
import { checkOutboxLag } from "@/lib/ops/outbox";
import { redisPersistenceCheckConfigured, runRedisPersistenceCheck } from "@/lib/ops/redis-persistence";

/**
 * ARCH-006: scheduled jobs run by the worker (times in JOBS_TZ, default
 * Africa/Lagos). The equivalent /api/platform/cron/* routes stay for manual
 * runs and for deployments without a worker; both paths are idempotent.
 */
export const JOBS: Job[] = [
  { name: "billing-cycle", schedule: { kind: "daily", at: "06:00" }, enabled: selfServeBillingEnabled, run: (now) => runBillingCycle(now) },
  { name: "retention", schedule: { kind: "daily", at: "03:00" }, run: (now) => purgeExpired(now) },
  // ARCH-013: re-run stored payment webhooks that failed (with backoff).
  { name: "webhook-retry", schedule: { kind: "every", minutes: 10 }, run: (now) => retryPendingWebhooks(now) },
  // AX-1: yesterday's brief for every active tenant (template unless the tenant enabled AI).
  // DM-011: nightly data-integrity checks → findings in the console (/integrity).
  { name: "integrity", schedule: { kind: "daily", at: "02:30" }, run: (now) => runIntegrity(now) },
  // STN-001: approved station days lock after the tenant's policy window.
  { name: "station-day-autolock", schedule: { kind: "daily", at: "03:00" }, run: (now) => autoLockDays(now) },
  // FLT-007: document expiry alerts (30/14/7 days, and on expiry).
  { name: "compliance-alerts", schedule: { kind: "daily", at: "07:00" }, run: (now) => runComplianceAlerts(now) },
  // PRC-002: when a price takes effect, stations with open sessions are told to take an interim reading.
  { name: "price-effect-notices", schedule: { kind: "every", minutes: 5 }, run: (now) => announceEffectivePrices(now) },
  // STN-008: lodgements the bank hasn't confirmed in time become exceptions.
  { name: "lodgement-overdue", schedule: { kind: "daily", at: "08:00" }, run: (now) => flagOverdueLodgements(now) },
  // TEN-002: workspaces suspended past the archive window are archived.
  { name: "tenant-archive", schedule: { kind: "daily", at: "00:30" }, run: (now) => archiveLongSuspended(now) },
  // EXC-001: exceptions past their SLA are escalated and the owners told.
  { name: "exception-escalation", schedule: { kind: "every", minutes: 15 }, run: (now) => escalateOverdue(now) },
  // DM-008: safety net for the KPI read models (events keep them current): re-project the last 3 days.
  { name: "kpi-refresh", schedule: { kind: "daily", at: "01:30" }, run: (now) => rebuildKpis({ from: new Date(now.getTime() - 3 * 86_400_000).toISOString().slice(0, 10) }) },
  // FIN-001: draft postpaid invoices for finished cycles; FIN-002: wallet credit pays open invoices; issued invoices past due go overdue; FIN-003: reminders and holds.
  { name: "client-invoicing", schedule: { kind: "daily", at: "05:00" }, run: async (now) => ({ ...(await draftCycleInvoices(now)), ...(await applyAllWalletCredit(now)), ...(await markOverdueInvoices(now)), ...(await runCollections(now)), ...(await retryFailedEInvoices(now)) }) },
  { name: "morning-brief", schedule: { kind: "daily", at: "06:30" }, run: (now) => generateAllBriefs(previousLocalDate(now)) },
  // OPS-008: the newest database backup (written by Dokploy at 02:00) must be < BACKUP_MAX_AGE_HOURS old; P1 alert otherwise.
  { name: "backup-freshness", schedule: { kind: "daily", at: "09:00" }, enabled: backupCheckConfigured, run: (now) => runBackupFreshnessCheck(now) },
  // CON-006: console broadcasts: start due campaigns and send the next throttled batch.
  { name: "comms-broadcasts", schedule: { kind: "every", minutes: 1 }, run: (now) => runBroadcasts(now) },
  // BIL-013: T-7 and T-1 warnings before a workspace waiting for deletion is deleted.
  { name: "tenant-deletion-warnings", schedule: { kind: "daily", at: "08:30" }, run: (now) => sendDeletionWarnings(now) },
  // TEN-004 / Q13: carry out deletions whose cooling-off has ended (off until switched on in console Settings → Compliance; TENANT_HARD_DELETE overrides).
  { name: "tenant-deletion", schedule: { kind: "daily", at: "04:00" }, run: async (now) => ((await hardDeleteEnabled()) ? deleteDueTenants(now) : { off: true }) },
  // BIL-011: build workspace exports the owners asked for (e-mailed as a signed link).
  { name: "workspace-exports", schedule: { kind: "every", minutes: 2 }, run: (now) => runQueuedExports(now) },
  // DM-008: order P&L snapshots for orders whose trips, deliveries, losses or payments changed (30 min window; overlapping runs are harmless).
  { name: "order-pnl-refresh", schedule: { kind: "every", minutes: 15 }, run: (now) => refreshOrderPnl(now, 30) },
  // DM-008: nightly safety net: order P&L for the last 120 days, and receivables / payables ageing at the new day.
  { name: "read-models-nightly", schedule: { kind: "daily", at: "01:45" }, run: async (now) => ({ orderPnl: await rebuildOrderPnl({ from: new Date(now.getTime() - 120 * 86_400_000).toISOString().slice(0, 10) }), ageing: await rebuildAgeing({ now }) }) },
  // DM-010: next months' partitions for tables already converted; weekly reminder when one passes ~20M rows.
  { name: "partition-maintenance", schedule: { kind: "daily", at: "04:15" }, run: (now) => runPartitionMaintenance(now) },
  // INV-004 (AX-4): days of cover and reorder suggestions per tank, from the last 28 days of sales.
  { name: "tank-forecasts", schedule: { kind: "daily", at: "04:30" }, run: (now) => refreshAllTankForecasts(now) },
  // STN-011: litre tests due within 7 days, or overdue, are announced (once per stage).
  { name: "litre-test-due", schedule: { kind: "daily", at: "07:15" }, run: (now) => runLitreTestDueAlerts(now) },
  // ARCH-014: outbound webhook delivery log kept 30 days.
  { name: "webhook-log-retention", schedule: { kind: "daily", at: "03:20" }, run: (now) => purgeWebhookLog(now) },
  // DM-004: a counterparty for every new customer, client, organization, supplier and transporter (until create paths dual-write); the report lists workspaces left unlinked.
  { name: "parties-sync", schedule: { kind: "daily", at: "02:30" }, run: () => syncAllParties() },
  // FLT-012 follow-up: pending trip offers expiring within 2 h remind the transporter's portal logins (once per offer).
  { name: "transporter-offer-reminders", schedule: { kind: "every", minutes: 15 }, run: (now) => runOfferExpiryReminders(now) },
  // FLT-008 / FLT-009 follow-up: unlifted product over 60 days (weekly), yesterday's outlier trips, trucks waiting past the free time.
  { name: "fleet-alerts", schedule: { kind: "daily", at: "07:30" }, run: (now) => runFleetAlerts(now) },
  // FIN-008: POS takings not settled by the acquirer in time (where the statement shows it) become exceptions.
  { name: "pos-settlement-overdue", schedule: { kind: "daily", at: "08:10" }, run: (now) => flagOverduePosSettlements(now) },
  // COM-002: fill approval requests past their window are closed as expired.
  { name: "client-fill-expiry", schedule: { kind: "every", minutes: 10 }, run: (now) => expireStaleApprovals(now) },
  // CON-009: e-mail staff about new support tickets and tickets past their SLA target (once each).
  { name: "support-alerts", schedule: { kind: "every", minutes: 10 }, run: (now) => runSupportAlerts(now) },
  // OPS-008: while RESTORE_DRILL_DATABASE_URL is set (during a drill), compare the restored copy with live. Use "Run now" on the console.
  { name: "restore-drill-check", schedule: { kind: "daily", at: "10:30" }, enabled: restoreDrillCheckConfigured, run: () => runRestoreDrillCheck() },
  // FIN-003: open promises to pay are closed as kept (paid since) or broken (date passed).
  { name: "collection-promises", schedule: { kind: "daily", at: "05:20" }, run: (now) => reviewPromises(now) },
  // FIN-010: last month's books e-mailed to the accountant on each workspace's chosen day (once per month).
  { name: "accounting-export-email", schedule: { kind: "daily", at: "06:40" }, run: (now) => sendDueAccountingExports(now) },
  // OPS-008 (15 §14): alerts that could not reach the alert channel are sent again (late, not lost).
  { name: "ops-alert-retry", schedule: { kind: "every", minutes: 5 }, enabled: opsAlertsConfigured, run: () => drainOpsAlertQueue() },
  // OPS-008 (15 §12 row 2): the queue Redis keeps its jobs on disk (AOF / snapshots); P2 alert otherwise.
  { name: "redis-persistence", schedule: { kind: "daily", at: "09:05" }, enabled: redisPersistenceCheckConfigured, run: (now) => runRedisPersistenceCheck(now) },
  // OPS-008 (15 §12 row 4): Dokploy's own backup is fresh (only when BACKUP_DOKPLOY_S3_PREFIX is set).
  { name: "dokploy-backup-freshness", schedule: { kind: "daily", at: "09:10" }, enabled: dokployBackupCheckConfigured, run: (now) => runDokployBackupCheck(now) },
  // PERF-002: outbox lag (oldest due event) as the job result; P2 alert past 10 min.
  { name: "outbox-lag", schedule: { kind: "every", minutes: 5 }, run: (now) => checkOutboxLag(now) },
  // Q4 follow-up (CON-012): build queued data subject export archives; delete those whose 7-day link expired.
  { name: "dsr-exports", schedule: { kind: "every", minutes: 5 }, run: (now) => runQueuedDsrExports(now) },
  // FIN-011 / Q15: NRS e-invoicing: due retries (invoices and credit notes) and payment updates for invoices paid since their IRN.
  { name: "einvoice-sync", schedule: { kind: "every", minutes: 30 }, run: (now) => syncEInvoices(now) },
];
