import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { STRICT_SCOPED } from "@/lib/db/scoped-models";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { urls } from "@/lib/hosts";
import { buildZip, type ZipEntry } from "@/lib/shared/zip";
import { deleteObject, presignPrivateGet, s3Configured, uploadPrivateExport } from "@/lib/storage/s3";
import { enqueueBillingNotice } from "@/lib/billing/comms";
import { getComplianceSettings } from "@/lib/platform/settings-compliance";

/**
 * BIL-011 / TEN-004: the owner's full workspace export (todov1/23 §3.4).
 *
 *   owner asks (Billing → Your data)  → WorkspaceExport QUEUED
 *   worker job `workspace-exports`    → RUNNING → READY (or FAILED, retried up to 3 times)
 *   e-mail + in-app "export ready"    → signed download link, valid 7 days
 *
 * The archive is a ZIP with one CSV per entity (every tenant table except
 * internal bookkeeping), `attachments.csv` listing every stored file the rows
 * point to, and `manifest.json` (row counts, truncation, time). Secrets
 * (password hashes, tokens, PINs) are never written. It is stored in the
 * private bucket; with no object storage configured, small exports are kept
 * in the row itself so self-hosted installs still work.
 *
 * Worker-safe: no next/* imports.
 */
const DAY = 86_400_000;
/** Q29: the default; the console setting shareLinkDays (Settings → Compliance) is what applies. */
export const EXPORT_LINK_DAYS = 7;
export const EXPORTS_PER_DAY = 3;
const MAX_ATTEMPTS = 3;
const PAGE = 2_000;
export const MAX_ROWS_PER_ENTITY = 200_000;
/** Without object storage the archive lives in the database row: keep that small. */
const MAX_INLINE_BYTES = 25 * 1024 * 1024;
const STUCK_AFTER_MS = 60 * 60_000;

/** Internal bookkeeping that means nothing outside OpsTrack (or is itself derived). */
const NOT_EXPORTED = new Set([
  "WorkspaceExport",
  "SyncCommand",
  "SyncChange",
  "JournalCounter",
  "ClientInvoiceCounter",
  "AnnouncementDismissal",
  "KpiStationDay",
  "KpiTenantDay",
  "PartyDuplicateDismissal",
  "CommsMessage",
  "NotificationDelivery",
]);

export function exportedModels(): string[] {
  return [...STRICT_SCOPED, "ActivityLog"].filter((m) => !NOT_EXPORTED.has(m)).sort();
}

/** Column names that are never exported. */
const SECRET_FIELD = /(password|secret|token|hash|salt|otp|pin$|pinCode|apiKey)/i;
/** Columns that point at stored files (listed in attachments.csv). */
const FILE_FIELD = /(url|key|receipt|photo|attachment|document|file|logo|image)/i;

/** One CSV cell: ISO dates, BigInt as digits, JSON for objects; formulas neutralised. */
export function exportCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s: string;
  if (v instanceof Date) s = v.toISOString();
  else if (typeof v === "bigint") s = v.toString();
  else if (v instanceof Uint8Array) s = `[${v.length} bytes not exported]`;
  else if (typeof v === "object") s = JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
  else s = String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]).filter((k) => !SECRET_FIELD.test(k));
  const lines = [cols.join(",")];
  for (const r of rows) lines.push(cols.map((c) => exportCell(r[c])).join(","));
  return lines.join("\r\n") + "\r\n";
}

type Delegate = { findMany: (args: unknown) => Promise<Record<string, unknown>[]> };
const delegateFor = (model: string) => (prisma as unknown as Record<string, Delegate | undefined>)[model.charAt(0).toLowerCase() + model.slice(1)];

async function readAll(model: string): Promise<{ rows: Record<string, unknown>[]; truncated: boolean }> {
  const d = delegateFor(model);
  if (!d) return { rows: [], truncated: false };
  const rows: Record<string, unknown>[] = [];
  try {
    let cursor: string | undefined;
    for (;;) {
      const page = await d.findMany({ take: PAGE, orderBy: { id: "asc" }, ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}) });
      rows.push(...page);
      if (page.length < PAGE) return { rows, truncated: false };
      if (rows.length >= MAX_ROWS_PER_ENTITY) return { rows: rows.slice(0, MAX_ROWS_PER_ENTITY), truncated: true };
      cursor = String(page[page.length - 1].id);
    }
  } catch {
    // A table without a single `id` key: one capped read instead of pages.
    const page = await d.findMany({ take: MAX_ROWS_PER_ENTITY + 1 });
    return { rows: page.slice(0, MAX_ROWS_PER_ENTITY), truncated: page.length > MAX_ROWS_PER_ENTITY };
  }
}

export type ExportManifest = {
  workspace: { id: string; slug: string; name: string };
  generatedAt: string;
  entities: Array<{ name: string; file: string; rows: number; truncated: boolean; error?: string }>;
  attachments: number;
  notes: string[];
};

const fileName = (model: string) => `${model.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase()}.csv`;

/** Build the archive for one workspace (reads in that workspace's context). */
export async function buildWorkspaceArchive(tenantId: string, now = new Date()): Promise<{ zip: Buffer; manifest: ExportManifest }> {
  return runWithContext({ mode: "tenant-admin", tenantId }, async () => {
    const tenant = await prisma.tenant.findUnique({
      where: { id: tenantId },
      select: { id: true, slug: true, name: true, companyEmail: true, companyPhone: true, website: true, addressLine1: true, addressLine2: true, city: true, region: true, country: true, createdAt: true, status: true },
    });
    if (!tenant) throw new DomainError(404, "not_found", "Workspace not found.");
    const entries: ZipEntry[] = [{ name: "workspace.csv", data: toCsv([tenant]) }];
    const manifest: ExportManifest = { workspace: { id: tenant.id, slug: tenant.slug, name: tenant.name }, generatedAt: now.toISOString(), entities: [], attachments: 0, notes: [] };
    const attachments: Record<string, unknown>[] = [];
    for (const model of exportedModels()) {
      const file = fileName(model);
      try {
        const { rows, truncated } = await readAll(model);
        if (rows.length) entries.push({ name: `data/${file}`, data: toCsv(rows) });
        manifest.entities.push({ name: model, file: `data/${file}`, rows: rows.length, truncated });
        for (const r of rows) {
          for (const [k, v] of Object.entries(r)) {
            if (typeof v === "string" && FILE_FIELD.test(k) && (/^https?:\/\//.test(v) || v.startsWith("tenants/"))) {
              attachments.push({ entity: model, id: r.id ?? "", field: k, location: v });
            }
          }
        }
      } catch (err) {
        logger.warn({ err, tenantId, model }, "workspace_export_entity_failed");
        manifest.entities.push({ name: model, file: `data/${file}`, rows: 0, truncated: false, error: "could_not_read" });
      }
    }
    // CON-009: the workspace's support requests and the replies it saw. Staff-only
    // internal notes and the staff members' ids stay with OpsTrack.
    try {
      const tickets = await prisma.supportTicket.findMany({
        where: { tenantId },
        orderBy: { number: "asc" },
        take: MAX_ROWS_PER_ENTITY,
        select: { id: true, number: true, channel: true, status: true, priority: true, subject: true, requesterName: true, requesterEmail: true, requesterPhone: true, firstRespondedAt: true, resolvedAt: true, closedAt: true, csatScore: true, csatComment: true, createdAt: true },
      });
      const messages = tickets.length
        ? await prisma.supportTicketMessage.findMany({
            where: { tenantId, internal: false, ticketId: { in: tickets.map((t) => t.id) } },
            orderBy: [{ ticketId: "asc" }, { createdAt: "asc" }],
            take: MAX_ROWS_PER_ENTITY,
            select: { ticketId: true, authorType: true, authorName: true, body: true, channel: true, createdAt: true },
          })
        : [];
      const numberOf = new Map(tickets.map((t) => [t.id, t.number]));
      if (tickets.length) entries.push({ name: "data/support_tickets.csv", data: toCsv(tickets.map((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== "id")))) });
      if (messages.length) entries.push({ name: "data/support_ticket_messages.csv", data: toCsv(messages.map(({ ticketId, ...m }) => ({ ticketNumber: numberOf.get(ticketId) ?? "", ...m }))) });
      manifest.entities.push({ name: "SupportTicket", file: "data/support_tickets.csv", rows: tickets.length, truncated: tickets.length >= MAX_ROWS_PER_ENTITY });
      manifest.entities.push({ name: "SupportTicketMessage", file: "data/support_ticket_messages.csv", rows: messages.length, truncated: messages.length >= MAX_ROWS_PER_ENTITY });
    } catch (err) {
      logger.warn({ err, tenantId }, "workspace_export_support_failed");
      manifest.entities.push({ name: "SupportTicket", file: "data/support_tickets.csv", rows: 0, truncated: false, error: "could_not_read" });
    }
    manifest.attachments = attachments.length;
    if (attachments.length) entries.push({ name: "attachments.csv", data: toCsv(attachments) });
    if (manifest.entities.some((e) => e.truncated)) manifest.notes.push(`Tables over ${MAX_ROWS_PER_ENTITY} rows are cut at that size; ask support for the full copy.`);
    manifest.notes.push("Files (receipts, documents, logos) are listed in attachments.csv; private files are not included in the archive.");
    manifest.notes.push("Passwords, PINs and access tokens are never exported.");
    entries.push({ name: "manifest.json", data: JSON.stringify(manifest, null, 2) });
    entries.push({
      name: "README.txt",
      data: `OpsTrack export of ${tenant.name} (${tenant.slug}), ${now.toISOString()}.\r\nOne CSV per table in data/ (UTF-8, comma separated, times in UTC). Money columns ending in Kobo are in kobo (divide by 100 for naira).\r\nmanifest.json lists every table with its row count.\r\n`,
    });
    return { zip: buildZip(entries, now), manifest };
  });
}

/* ---------------- signed download links ---------------- */

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}

export function signExport(tenantId: string, exportId: string, exp: number): string {
  return createHmac("sha256", secret()).update(`workspace-export:${tenantId}:${exportId}:${exp}`).digest("base64url");
}

export function verifyExportSignature(tenantId: string, exportId: string, exp: number, sig: string, now = Date.now()): boolean {
  if (!Number.isFinite(exp) || exp < now) return false;
  const want = Buffer.from(signExport(tenantId, exportId, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

export function exportDownloadUrl(slug: string, tenantId: string, exportId: string, expiresAt: Date): string {
  const exp = expiresAt.getTime();
  const q = new URLSearchParams({ t: tenantId, exp: String(exp), sig: signExport(tenantId, exportId, exp) });
  return urls.tenant(slug, `/api/tenant/workspace/exports/${exportId}/download?${q.toString()}`);
}

/* ---------------- owner actions ---------------- */

export function exportJson(e: { id: string; status: string; sizeBytes: number | null; requestedAt: Date; completedAt: Date | null; expiresAt: Date | null; error: string | null; manifest: unknown }, now = new Date()) {
  const expired = e.status === "READY" && !!e.expiresAt && e.expiresAt <= now;
  const m = e.manifest as ExportManifest | null;
  return {
    id: e.id,
    status: expired ? "EXPIRED" : e.status,
    sizeBytes: e.sizeBytes,
    requestedAt: e.requestedAt.toISOString(),
    completedAt: e.completedAt?.toISOString() ?? null,
    expiresAt: e.expiresAt?.toISOString() ?? null,
    error: e.status === "FAILED" ? (e.error ?? "The export failed.") : null,
    tables: m ? m.entities.filter((x) => x.rows > 0).length : null,
    rows: m ? m.entities.reduce((n, x) => n + x.rows, 0) : null,
  };
}

const exportSelect = { id: true, status: true, sizeBytes: true, requestedAt: true, completedAt: true, expiresAt: true, error: true, manifest: true } as const;

/** Call with the tenant context bound. */
export async function listExports(tenantId: string) {
  const rows = await prisma.workspaceExport.findMany({ where: { tenantId }, orderBy: { requestedAt: "desc" }, take: 10, select: exportSelect });
  return rows.map((r) => exportJson(r));
}

/** Call with the tenant context bound. One at a time; a few per day. */
export async function requestExport(tenantId: string, userId: string, now = new Date()) {
  const recent = await prisma.workspaceExport.findMany({ where: { tenantId, requestedAt: { gte: new Date(now.getTime() - DAY) } }, select: { status: true } });
  if (recent.some((r) => r.status === "QUEUED" || r.status === "RUNNING")) {
    throw new DomainError(409, "export_in_progress", "An export is already being prepared. We'll e-mail you when it's ready.");
  }
  if (recent.length >= EXPORTS_PER_DAY) {
    throw new DomainError(429, "export_limit_reached", `You can ask for ${EXPORTS_PER_DAY} exports a day. Use the latest one, or try again tomorrow.`);
  }
  const row = await prisma.workspaceExport.create({ data: { tenantId, requestedById: userId, status: "QUEUED", requestedAt: now }, select: exportSelect });
  return exportJson(row, now);
}

/**
 * The archive for a download: a short presigned link (object storage) or the
 * bytes (inline fallback). Call in a context that can read the row.
 */
export async function exportForDownload(tenantId: string, exportId: string, now = new Date()): Promise<{ redirect: string } | { bytes: Buffer; filename: string }> {
  const e = await prisma.workspaceExport.findFirst({ where: { id: exportId, tenantId }, select: { status: true, objectKey: true, content: true, expiresAt: true, requestedAt: true } });
  if (!e) throw new DomainError(404, "not_found", "Export not found.");
  if (e.status !== "READY") throw new DomainError(409, "export_not_ready", "This export isn't ready yet.");
  if (e.expiresAt && e.expiresAt <= now) throw new DomainError(410, "export_expired", "This download link has expired. Ask for a new export in Billing.");
  if (e.objectKey) return { redirect: await presignPrivateGet(e.objectKey, 300) };
  if (e.content) return { bytes: Buffer.from(e.content), filename: `opstrack-export-${e.requestedAt.toISOString().slice(0, 10)}.zip` };
  throw new DomainError(410, "export_expired", "This export is no longer available. Ask for a new one in Billing.");
}

/* ---------------- worker ---------------- */

/** Worker job: build queued exports (and retry stuck or failed ones). Platform context. */
/**
 * BIL-011: once a download link has expired, the archive is removed: the
 * object in the private bucket is deleted and inline content cleared. The row
 * stays (it shows as expired, and the owner can ask for a new export). An
 * object that cannot be deleted keeps its key and is tried again next run.
 */
export async function purgeExpiredExports(now = new Date(), limit = 20): Promise<number> {
  const due = await prisma.workspaceExport.findMany({
    where: { status: "READY", expiresAt: { lte: now }, OR: [{ objectKey: { not: null } }, { content: { not: null } }] },
    select: { id: true, tenantId: true, objectKey: true },
    orderBy: { expiresAt: "asc" },
    take: limit,
  });
  let purged = 0;
  for (const e of due) {
    if (e.objectKey && s3Configured()) {
      try {
        await deleteObject(e.objectKey, "private");
      } catch (err) {
        logger.warn({ err, exportId: e.id, tenantId: e.tenantId }, "workspace_export_purge_failed");
        continue;
      }
    }
    await prisma.workspaceExport.updateMany({ where: { id: e.id, tenantId: e.tenantId }, data: { objectKey: null, content: null } });
    purged++;
  }
  return purged;
}

export async function runQueuedExports(now = new Date(), opts: { limit?: number } = {}): Promise<{ built: number; failed: number; expiredPurged?: number }> {
  const out: { built: number; failed: number; expiredPurged?: number } = { built: 0, failed: 0 };
  const due = await prisma.workspaceExport.findMany({
    where: {
      attempts: { lt: MAX_ATTEMPTS },
      OR: [{ status: "QUEUED" }, { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } }],
    },
    orderBy: { requestedAt: "asc" },
    take: opts.limit ?? 3,
    select: { id: true, tenantId: true, status: true, startedAt: true },
  });
  for (const job of due) {
    // Claim it (another worker may have taken it meanwhile).
    const claimed = await prisma.workspaceExport.updateMany({
      where: { id: job.id, status: job.status, startedAt: job.startedAt },
      data: { status: "RUNNING", startedAt: now, attempts: { increment: 1 } },
    });
    if (!claimed.count) continue;
    try {
      const { zip, manifest } = await buildWorkspaceArchive(job.tenantId, now);
      let objectKey: string | null = null;
      let content: Uint8Array<ArrayBuffer> | null = null;
      if (s3Configured()) objectKey = (await uploadPrivateExport({ tenantId: job.tenantId, body: zip })).key;
      else if (zip.length <= MAX_INLINE_BYTES) content = new Uint8Array(zip);
      else throw new DomainError(503, "storage_unconfigured", "The export is too large to keep without object storage.");
      const expiresAt = new Date(now.getTime() + (await getComplianceSettings()).shareLinkDays * DAY);
      const tenant = await prisma.tenant.findUnique({ where: { id: job.tenantId }, select: { slug: true } });
      await prisma.$transaction(async (tx) => {
        await tx.workspaceExport.update({
          where: { id: job.id },
          data: { status: "READY", objectKey, content, sizeBytes: zip.length, manifest: manifest as object, completedAt: new Date(), expiresAt, error: null },
        });
        if (tenant) {
          await enqueueBillingNotice(tx, job.tenantId, "export_ready", { date: expiresAt, actionUrl: exportDownloadUrl(tenant.slug, job.tenantId, job.id, expiresAt) }, `export_ready:${job.id}`);
        }
      });
      out.built++;
    } catch (err) {
      out.failed++;
      logger.error({ err, exportId: job.id, tenantId: job.tenantId }, "workspace_export_failed");
      const message = err instanceof DomainError ? err.message : "The export could not be built. It will be retried; contact support if it keeps failing.";
      await prisma.workspaceExport.update({ where: { id: job.id }, data: { status: "FAILED", error: message } }).catch(() => undefined);
      // A failed attempt goes back in the queue until it runs out of attempts.
      await prisma.workspaceExport.updateMany({ where: { id: job.id, attempts: { lt: MAX_ATTEMPTS } }, data: { status: "QUEUED" } }).catch(() => undefined);
    }
  }
  try {
    out.expiredPurged = await purgeExpiredExports(now);
  } catch (err) {
    logger.warn({ err }, "workspace_export_purge_run_failed");
  }
  return out;
}
