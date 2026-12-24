import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { buildXlsx, type Sheet } from "@/lib/format/xlsx";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf, type BusinessDate } from "@/lib/shared/time";
import { buildAccountingExport, exportFileBase, periodRange, sheetCsv, type ExportFormat } from "./accounting-export";

/**
 * FIN-010: the books e-mailed to the accountant every month. On the chosen
 * day (1 to 28) the worker sends last month's journal, trial balance and
 * chart of accounts (the same files as the Exports page) to up to five
 * addresses, as one XLSX workbook or three CSV files. A month goes out once
 * (`lastSentPeriod` is claimed before sending; a failure releases it and
 * keeps the error for the settings card). "Send now" sends any month again.
 */
export const MAX_RECIPIENTS = 5;
/** Above this the files are not attached; the e-mail says to download them from the Exports page. */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;

export type ScheduleView = {
  enabled: boolean;
  recipients: string[];
  format: ExportFormat;
  sendOnDay: number;
  lastSentPeriod: string | null;
  lastSentAt: string | null;
  lastError: string | null;
};

const DEFAULTS: ScheduleView = { enabled: false, recipients: [], format: "xlsx", sendOnDay: 5, lastSentPeriod: null, lastSentAt: null, lastError: null };

function toView(s: { enabled: boolean; recipients: string[]; format: string; sendOnDay: number; lastSentPeriod: string | null; lastSentAt: Date | null; lastError: string | null } | null): ScheduleView {
  if (!s) return { ...DEFAULTS };
  return { enabled: s.enabled, recipients: s.recipients, format: s.format === "csv" ? "csv" : "xlsx", sendOnDay: s.sendOnDay, lastSentPeriod: s.lastSentPeriod, lastSentAt: s.lastSentAt?.toISOString() ?? null, lastError: s.lastError };
}

export async function getExportSchedule(tenantId: string): Promise<ScheduleView> {
  return toView(await prisma.accountingExportSchedule.findFirst({ where: { tenantId } }));
}

export type ScheduleInput = { enabled: boolean; recipients: string[]; format: ExportFormat; sendOnDay: number };

export async function saveExportSchedule(tenantId: string, input: ScheduleInput, userId: string) {
  const recipients = [...new Set(input.recipients.map((r) => r.trim().toLowerCase()).filter(Boolean))];
  if (recipients.length > MAX_RECIPIENTS) throw new DomainError(400, "validation_error", `Up to ${MAX_RECIPIENTS} addresses.`);
  if (input.enabled && !recipients.length) throw new DomainError(400, "validation_error", "Add the accountant's e-mail address before switching the monthly e-mail on.");
  if (!Number.isInteger(input.sendOnDay) || input.sendOnDay < 1 || input.sendOnDay > 28) throw new DomainError(400, "validation_error", "The day is between 1 and 28.");
  const before = await getExportSchedule(tenantId);
  const data = { enabled: input.enabled, recipients, format: input.format, sendOnDay: input.sendOnDay, updatedById: userId };
  const saved = await prisma.accountingExportSchedule.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data });
  return { before, after: toView(saved) };
}

/** The month before the one `today` is in, as YYYY-MM. Pure. */
export function previousPeriod(today: BusinessDate | string): string {
  const y = Number(today.slice(0, 4));
  const m = Number(today.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}

/** Whether last month should go out today. Pure. */
export function isDue(s: { enabled: boolean; sendOnDay: number; lastSentPeriod: string | null; recipients: string[] }, today: BusinessDate | string): string | null {
  if (!s.enabled || !s.recipients.length) return null;
  if (Number(today.slice(8, 10)) < s.sendOnDay) return null;
  const period = previousPeriod(today);
  return s.lastSentPeriod && s.lastSentPeriod >= period ? null : period;
}

/** Build the files and send them. Throws on failure (the caller records it). */
export async function sendAccountingExport(tenantId: string, period: string, recipients: string[], format: ExportFormat) {
  periodRange(period);
  if (!recipients.length) throw new DomainError(400, "validation_error", "No addresses to send to.");
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId }, select: { name: true } });
  const name = tenant?.name ?? "Your business";
  const sheets: Sheet[] = [];
  const missing: string[] = [];
  for (const kind of ["journal", "trial-balance", "chart"] as const) {
    try {
      sheets.push(await buildAccountingExport(tenantId, kind, period));
    } catch (e) {
      if (e instanceof DomainError && e.code === "export_too_large") missing.push(kind);
      else throw e;
    }
  }
  const base = exportFileBase(`${name}-${period}`);
  const files = format === "xlsx"
    ? [{ filename: `opstrack-books-${base}.xlsx`, content: buildXlsx(sheets), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }]
    : sheets.map((s) => ({ filename: `opstrack-${exportFileBase(s.name)}.csv`, content: Buffer.from(sheetCsv(s), "utf8"), contentType: "text/csv; charset=utf-8" }));
  const size = files.reduce((n, f) => n + f.content.length, 0);
  const attach = size <= MAX_ATTACHMENT_BYTES;
  const journalLines = sheets.find((s) => s.name.startsWith("Journal"))?.rows.length ?? 0;
  const body = [
    `Attached are the books of ${name} for ${period}: the journal (${journalLines.toLocaleString("en-NG")} line${journalLines === 1 ? "" : "s"}), the trial balance at the end of the month and the chart of accounts with your account codes.`,
    ...(missing.length ? [`The ${missing.join(" and ")} had too many lines to send by e-mail. Download ${missing.length === 1 ? "it" : "them"} from Finance > Exports.`] : []),
    ...(!attach ? ["The files were too large to attach. Download them from Finance > Exports in OpsTrack."] : []),
    "Figures for a month that is not yet closed can still change. You get this e-mail because the business set up a monthly export to this address.",
  ].join("\n");
  await sendEmail({
    to: recipients.join(", "),
    subject: `${name}: books for ${period}`,
    html: notificationEmail({ title: `Books for ${period}`, body, moduleLabel: "Finance" }),
    ...(attach ? { attachments: files } : {}),
  });
  return { period, recipients, files: attach ? files.map((f) => f.filename) : [], journalLines };
}

/** Worker job: every workspace whose day has come gets last month's books, once. */
export async function sendDueAccountingExports(now = new Date()) {
  const schedules = await prisma.accountingExportSchedule.findMany({
    where: { enabled: true, tenant: { status: "ACTIVE" } },
    select: { id: true, tenantId: true, enabled: true, recipients: true, format: true, sendOnDay: true, lastSentPeriod: true, lastSentAt: true },
    take: 5_000,
  });
  let sent = 0;
  let failed = 0;
  for (const s of schedules) {
    const policy = await getTenantPolicy(s.tenantId, now);
    const period = isDue(s, businessDateOf(now, policy.timezone));
    if (!period) continue;
    // Claim the month first so an overlapping run can't send it twice.
    const claimed = await prisma.accountingExportSchedule.updateMany({
      where: { id: s.id, tenantId: s.tenantId, OR: [{ lastSentPeriod: null }, { lastSentPeriod: { lt: period } }] },
      data: { lastSentPeriod: period, lastSentAt: now, lastError: null },
    });
    if (!claimed.count) continue;
    try {
      await sendAccountingExport(s.tenantId, period, s.recipients, s.format === "csv" ? "csv" : "xlsx");
      sent++;
    } catch (err) {
      failed++;
      logger.error({ err, tenantId: s.tenantId, period }, "accounting_export_email_failed");
      await prisma.accountingExportSchedule.updateMany({
        where: { id: s.id, tenantId: s.tenantId, lastSentPeriod: period },
        data: { lastSentPeriod: s.lastSentPeriod, lastSentAt: s.lastSentAt, lastError: (err instanceof Error ? err.message : "Sending failed.").slice(0, 300) },
      });
    }
  }
  return { schedules: schedules.length, exportsSent: sent, exportsFailed: failed };
}
