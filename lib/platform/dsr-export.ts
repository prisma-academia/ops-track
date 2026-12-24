import { createHmac, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { urls } from "@/lib/hosts";
import { buildZip, type ZipEntry } from "@/lib/shared/zip";
import { toCsv } from "@/lib/tenant/export";
import { deleteObject, presignPrivateGet, s3Configured, uploadPrivateDsrExport } from "@/lib/storage/s3";
import { sendEmail } from "@/lib/email/send";
import { dsrExportReadyEmail } from "@/lib/email/templates";
import { findSubjectRecords } from "./dsr";

/**
 * Q4 follow-up (CON-012): the "copy of my data" answer, built automatically.
 *
 *   EXPORT request in progress + identity checked → DsrExport QUEUED (lib/platform/dsr.ts)
 *   worker job `dsr-exports` (or the console's "Build now") → RUNNING → READY | FAILED (3 tries)
 *   staff e-mail the signed link to the person (or copy it) → valid 7 days
 *   link expired → archive deleted from storage, the row stays as history
 *
 * The archive is a ZIP: `data.json` (every record, nested by type), one CSV
 * per record type in `csv/`, `files.csv` listing the stored files the
 * records point to, `manifest.json` (counts only) and `README.txt`. Secrets
 * (password hashes, PINs, authenticator seeds, tokens) are never written.
 * Without object storage the archive is kept in the row (25 MB cap).
 *
 * Platform context. Worker-safe: no next/* imports.
 */
const DAY = 86_400_000;
export const DSR_EXPORT_LINK_DAYS = 7;
const MAX_ATTEMPTS = 3;
const MAX_ROWS = 5_000;
const MAX_INLINE_BYTES = 25 * 1024 * 1024;
const STUCK_AFTER_MS = 60 * 60_000;

/** Never exported (same rule as the workspace export, plus sealed secrets and push tokens). */
const SECRET_FIELD = /(password|secret|token|hash|salt|otp|pin$|pinCode|apiKey|Enc$)/i;
/** Columns that point at stored files (listed in files.csv). */
const FILE_FIELD = /(url|key|receipt|photo|attachment|document|file|logo|image)/i;

type Row = Record<string, unknown>;

function scrub(row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (SECRET_FIELD.test(k)) continue;
    out[k] = v instanceof Uint8Array ? `[${v.length} bytes not exported]` : v;
  }
  return out;
}

const jsonReplacer = (_k: string, v: unknown) => (typeof v === "bigint" ? v.toString() : v);

export type DsrExportManifest = { generatedAt: string; reference: string; entities: Array<{ name: string; rows: number }>; files: number; notes: string[] };

/** Everything we hold about the person, by record type (secrets removed). */
async function collect(r: { id: string; reference: string; tenantId: string | null; subjectEmail: string | null; subjectPhone: string | null }) {
  const found = await findSubjectRecords(r);
  const idsOf = (xs: { id: string }[]) => xs.map((x) => x.id);
  const ids = {
    tenantUsers: idsOf(found.tenantUsers),
    clients: idsOf(found.clients),
    drivers: idsOf(found.drivers),
    staff: idsOf(found.staff),
    leads: idsOf(found.leads),
    clientMembers: idsOf(found.clientMembers),
    clientDrivers: idsOf(found.clientDrivers),
    transporterMembers: idsOf(found.transporterMembers),
    parties: idsOf(found.parties),
  };
  const some = (xs: string[]) => xs.length > 0;
  const logins = [...ids.tenantUsers, ...ids.clients, ...ids.staff, ...ids.clientMembers, ...ids.transporterMembers];

  const [workspaceStaff, customers, fleetDrivers, consoleStaff, leads, customerTeam, customerDrivers, transporterMembers, parties, kyc, driverDocuments, fills, signIns, activity] = await Promise.all([
    some(ids.tenantUsers) ? prisma.tenantUser.findMany({ where: { id: { in: ids.tenantUsers } } }) : [],
    some(ids.clients) ? prisma.client.findMany({ where: { id: { in: ids.clients } } }) : [],
    some(ids.drivers) ? prisma.driver.findMany({ where: { id: { in: ids.drivers } } }) : [],
    some(ids.staff) ? prisma.platformUser.findMany({ where: { id: { in: ids.staff } } }) : [],
    some(ids.leads) ? prisma.demoRequest.findMany({ where: { id: { in: ids.leads } } }) : [],
    some(ids.clientMembers) ? prisma.clientMember.findMany({ where: { id: { in: ids.clientMembers } } }) : [],
    some(ids.clientDrivers) ? prisma.clientDriver.findMany({ where: { id: { in: ids.clientDrivers } } }) : [],
    some(ids.transporterMembers) ? prisma.transporterMember.findMany({ where: { id: { in: ids.transporterMembers } } }) : [],
    some(ids.parties) ? prisma.party.findMany({ where: { id: { in: ids.parties } } }) : [],
    some(ids.clients) ? prisma.clientKycDocument.findMany({ where: { clientId: { in: ids.clients } }, take: MAX_ROWS }) : [],
    some(ids.drivers) ? prisma.complianceDocument.findMany({ where: { driverId: { in: ids.drivers } }, take: MAX_ROWS }) : [],
    some(ids.clients) || some(ids.clientDrivers)
      ? prisma.clientFuelOrder.findMany({
          where: { OR: [...(some(ids.clients) ? [{ clientId: { in: ids.clients } }] : []), ...(some(ids.clientDrivers) ? [{ driverId: { in: ids.clientDrivers } }] : [])] },
          orderBy: { createdAt: "desc" },
          take: MAX_ROWS,
          select: { id: true, tenantId: true, clientId: true, driverId: true, vehicleId: true, stationId: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, status: true, odometerReading: true, driverPhotoUrl: true, dispensedAt: true, createdAt: true },
        })
      : [],
    some(logins)
      ? prisma.session.findMany({ where: { userId: { in: logins } }, orderBy: { issuedAt: "desc" }, take: MAX_ROWS, select: { userType: true, tenantId: true, issuedAt: true, expiresAt: true, revokedAt: true, lastSeenAt: true, ip: true, userAgent: true } })
      : [],
    some(logins)
      ? prisma.activityLog.findMany({ where: { actorId: { in: logins } }, orderBy: { createdAt: "desc" }, take: MAX_ROWS, select: { createdAt: true, tenantId: true, actorType: true, action: true, targetType: true, targetId: true, ip: true } })
      : [],
  ]);

  const entities: Record<string, Row[]> = {
    workspace_staff: workspaceStaff,
    customers,
    customer_team_members: customerTeam,
    customer_drivers: customerDrivers,
    fleet_drivers: fleetDrivers,
    transporter_portal_members: transporterMembers,
    party_contacts: parties,
    opstrack_staff: consoleStaff,
    demo_requests: leads,
    customer_kyc_documents: kyc,
    fleet_driver_documents: driverDocuments,
    customer_fills: fills,
    sign_ins: signIns,
    activity,
  };
  return Object.fromEntries(Object.entries(entities).map(([k, rows]) => [k, rows.map(scrub)])) as Record<string, Row[]>;
}

/** Build the archive for one request. */
export async function buildDsrArchive(r: { id: string; reference: string; type: string; subjectName: string; receivedAt: Date; tenantId: string | null; subjectEmail: string | null; subjectPhone: string | null }, now = new Date()) {
  const records = await collect(r);
  const files: Row[] = [];
  for (const [entity, rows] of Object.entries(records)) {
    for (const row of rows) {
      for (const [k, v] of Object.entries(row)) {
        if (typeof v === "string" && FILE_FIELD.test(k) && (/^https?:\/\//.test(v) || v.startsWith("tenants/") || v.startsWith("/api/tenant/files/"))) files.push({ record: entity, id: row.id ?? "", field: k, location: v });
      }
    }
  }
  const manifest: DsrExportManifest = {
    generatedAt: now.toISOString(),
    reference: r.reference,
    entities: Object.entries(records).map(([name, rows]) => ({ name, rows: rows.length })),
    files: files.length,
    notes: [
      `Lists over ${MAX_ROWS} rows (fills, sign-ins, activity) hold the newest ${MAX_ROWS}.`,
      "Stored files (documents, photos) are listed in files.csv; ask us if you want a copy of a file.",
      "Passwords, PINs, authenticator seeds and access tokens are never exported.",
    ],
  };
  const entries: ZipEntry[] = [
    {
      name: "data.json",
      data: JSON.stringify({ request: { reference: r.reference, receivedAt: r.receivedAt.toISOString(), name: r.subjectName }, generatedAt: manifest.generatedAt, records }, jsonReplacer, 2),
    },
  ];
  for (const [name, rows] of Object.entries(records)) if (rows.length) entries.push({ name: `csv/${name}.csv`, data: toCsv(rows) });
  if (files.length) entries.push({ name: "files.csv", data: toCsv(files) });
  entries.push({ name: "manifest.json", data: JSON.stringify(manifest, null, 2) });
  entries.push({
    name: "README.txt",
    data: `Copy of the personal data OpsTrack holds about ${r.subjectName} (request ${r.reference}), ${manifest.generatedAt}.\r\ndata.json has every record; csv/ has one file per record type (UTF-8, comma separated, times in UTC).\r\nmanifest.json lists the record types and how many rows each has.\r\n`,
  });
  return { zip: buildZip(entries, now), manifest };
}

/* ---------------- signed links ---------------- */

function secret(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return s;
}

export function signDsrExport(exportId: string, exp: number): string {
  return createHmac("sha256", secret()).update(`dsr-export:${exportId}:${exp}`).digest("base64url");
}

export function verifyDsrExportSignature(exportId: string, exp: number, sig: string, now = Date.now()): boolean {
  if (!Number.isFinite(exp) || exp < now) return false;
  const want = Buffer.from(signDsrExport(exportId, exp));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** The link the person opens (no sign-in), on the console host; valid until the export expires. */
export function dsrExportDownloadUrl(requestId: string, exportId: string, expiresAt: Date): string {
  const exp = expiresAt.getTime();
  const q = new URLSearchParams({ e: exportId, exp: String(exp), sig: signDsrExport(exportId, exp) });
  return urls.platform(`/api/platform/dsr/${requestId}/export/download?${q.toString()}`);
}

/* ---------------- console ---------------- */

type ExportRow = { id: string; requestId: string; status: string; sizeBytes: number | null; requestedAt: Date; completedAt: Date | null; expiresAt: Date | null; error: string | null; sentAt: Date | null; downloadCount: number; lastDownloadedAt: Date | null; attempts: number };
const exportSelect = { id: true, requestId: true, status: true, sizeBytes: true, requestedAt: true, completedAt: true, expiresAt: true, error: true, sentAt: true, downloadCount: true, lastDownloadedAt: true, attempts: true } as const;

export function dsrExportJson(e: ExportRow, now = new Date()) {
  const expired = e.status === "READY" && !!e.expiresAt && e.expiresAt <= now;
  return {
    id: e.id,
    status: expired ? "EXPIRED" : e.status,
    sizeBytes: e.sizeBytes,
    requestedAt: e.requestedAt.toISOString(),
    completedAt: e.completedAt?.toISOString() ?? null,
    expiresAt: e.expiresAt?.toISOString() ?? null,
    error: e.status === "FAILED" ? (e.error ?? "The export failed.") : null,
    sentAt: e.sentAt?.toISOString() ?? null,
    downloadCount: e.downloadCount,
    lastDownloadedAt: e.lastDownloadedAt?.toISOString() ?? null,
    /** The signed link is never in this JSON: staff ask for it (audited) or e-mail it. */
    linkAvailable: e.status === "READY" && !expired,
  };
}

export async function latestDsrExport(requestId: string, now = new Date()) {
  const e = await prisma.dsrExport.findFirst({ where: { requestId }, orderBy: { requestedAt: "desc" }, select: exportSelect });
  return e ? dsrExportJson(e, now) : null;
}

async function exportableRequest(requestId: string) {
  const r = await prisma.dataSubjectRequest.findFirst({ where: { id: requestId } });
  if (!r) throw new DomainError(404, "not_found", "Request not found.");
  if (r.type !== "EXPORT" || r.status !== "IN_PROGRESS") throw new DomainError(409, "dsr_not_exportable", "Only an export request that is in progress can build a copy of the data.");
  if (!r.identityVerifiedAt) throw new DomainError(409, "dsr_identity_unverified", "Check who the person is before you send anything.");
  return r;
}

/** Console "Build again": queue a fresh archive (one at a time). */
export async function requestDsrExport(requestId: string, actorId: string, now = new Date()) {
  const r = await exportableRequest(requestId);
  const running = await prisma.dsrExport.findFirst({ where: { requestId, status: { in: ["QUEUED", "RUNNING"] } }, select: { id: true } });
  if (running) throw new DomainError(409, "export_in_progress", "A copy is already being prepared.");
  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.dsrExport.create({ data: { requestId, requestedById: actorId, status: "QUEUED", requestedAt: now }, select: exportSelect });
    await tx.dataSubjectRequestAction.create({ data: { requestId, kind: "export_queued", note: "Copy of the person's data queued again.", actorId, createdAt: now } });
    return created;
  });
  return { request: r, export: dsrExportJson(row, now) };
}

/** E-mail the signed link to the address on the request (it was checked with the identity). */
export async function sendDsrExportLink(requestId: string, actorId: string, now = new Date()) {
  const r = await exportableRequest(requestId);
  if (!r.subjectEmail) throw new DomainError(409, "dsr_export_no_email", "This request has no e-mail address. Copy the link and send it another way.");
  const e = await prisma.dsrExport.findFirst({ where: { requestId, status: "READY", expiresAt: { gt: now } }, orderBy: { requestedAt: "desc" }, select: exportSelect });
  if (!e || !e.expiresAt) throw new DomainError(409, "export_not_ready", "The copy isn't ready yet.");
  await sendEmail({
    to: r.subjectEmail,
    subject: "Your copy of your data",
    html: dsrExportReadyEmail({ name: r.subjectName, reference: r.reference, downloadUrl: dsrExportDownloadUrl(requestId, e.id, e.expiresAt), expiresAt: e.expiresAt }),
  });
  await prisma.$transaction([
    prisma.dsrExport.updateMany({ where: { id: e.id }, data: { sentAt: now } }),
    prisma.dataSubjectRequestAction.create({ data: { requestId, kind: "export_sent", note: `Download link e-mailed to the person (works until ${e.expiresAt.toISOString().slice(0, 10)}).`, actorId, createdAt: now } }),
  ]);
  return { request: r, export: dsrExportJson({ ...e, sentAt: now }, now) };
}

/** The signed link of the current copy, for staff to send another way (audited by the route). */
export async function dsrExportLink(requestId: string, now = new Date()) {
  const r = await exportableRequest(requestId);
  const e = await prisma.dsrExport.findFirst({ where: { requestId, status: "READY", expiresAt: { gt: now } }, orderBy: { requestedAt: "desc" }, select: exportSelect });
  if (!e || !e.expiresAt) throw new DomainError(409, "export_not_ready", "The copy isn't ready yet.");
  return { request: r, exportId: e.id, url: dsrExportDownloadUrl(requestId, e.id, e.expiresAt), expiresAt: e.expiresAt.toISOString() };
}

/** The archive for a download: a short presigned link (object storage) or the bytes. */
export async function dsrExportForDownload(requestId: string, exportId: string, now = new Date()): Promise<{ tenantId: string | null } & ({ redirect: string } | { bytes: Buffer; filename: string })> {
  const e = await prisma.dsrExport.findFirst({ where: { id: exportId, requestId }, select: { status: true, objectKey: true, content: true, expiresAt: true, request: { select: { reference: true, tenantId: true } } } });
  if (!e) throw new DomainError(404, "not_found", "Export not found.");
  if (e.status !== "READY") throw new DomainError(409, "export_not_ready", "This copy isn't ready yet.");
  if (e.expiresAt && e.expiresAt <= now) throw new DomainError(410, "export_expired", "This download link has expired. Ask us for a new copy.");
  await prisma.dsrExport.updateMany({ where: { id: exportId }, data: { downloadCount: { increment: 1 }, lastDownloadedAt: now } });
  const tenantId = e.request.tenantId;
  if (e.objectKey) return { tenantId, redirect: await presignPrivateGet(e.objectKey, 300) };
  if (e.content) return { tenantId, bytes: Buffer.from(e.content), filename: `opstrack-data-${e.request.reference.toLowerCase()}.zip` };
  throw new DomainError(410, "export_expired", "This copy is no longer available. Ask us for a new one.");
}

/* ---------------- worker ---------------- */

/** Once the link has expired the archive is deleted; the row stays as history. */
export async function purgeExpiredDsrExports(now = new Date(), limit = 20): Promise<number> {
  const due = await prisma.dsrExport.findMany({
    where: { status: "READY", expiresAt: { lte: now }, OR: [{ objectKey: { not: null } }, { content: { not: null } }] },
    select: { id: true, objectKey: true },
    orderBy: { expiresAt: "asc" },
    take: limit,
  });
  let purged = 0;
  for (const e of due) {
    if (e.objectKey && s3Configured()) {
      try {
        await deleteObject(e.objectKey, "private");
      } catch (err) {
        logger.warn({ err, exportId: e.id }, "dsr_export_purge_failed");
        continue;
      }
    }
    await prisma.dsrExport.updateMany({ where: { id: e.id }, data: { objectKey: null, content: null } });
    purged++;
  }
  return purged;
}

/** Worker job `dsr-exports`: build queued archives (and retry stuck or failed ones), then purge expired ones. */
export async function runQueuedDsrExports(now = new Date(), opts: { limit?: number; requestId?: string } = {}): Promise<{ built: number; failed: number; expiredPurged?: number }> {
  const out: { built: number; failed: number; expiredPurged?: number } = { built: 0, failed: 0 };
  const due = await prisma.dsrExport.findMany({
    where: {
      ...(opts.requestId ? { requestId: opts.requestId } : {}),
      attempts: { lt: MAX_ATTEMPTS },
      OR: [{ status: "QUEUED" }, { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - STUCK_AFTER_MS) } }],
    },
    orderBy: { requestedAt: "asc" },
    take: opts.limit ?? 5,
    select: { id: true, requestId: true, status: true, startedAt: true },
  });
  for (const job of due) {
    const claimed = await prisma.dsrExport.updateMany({ where: { id: job.id, status: job.status, startedAt: job.startedAt }, data: { status: "RUNNING", startedAt: now, attempts: { increment: 1 } } });
    if (!claimed.count) continue;
    try {
      const r = await prisma.dataSubjectRequest.findFirst({ where: { id: job.requestId } });
      if (!r) throw new DomainError(404, "not_found", "Request not found.");
      const { zip, manifest } = await buildDsrArchive(r, now);
      let objectKey: string | null = null;
      let content: Uint8Array<ArrayBuffer> | null = null;
      if (s3Configured()) objectKey = (await uploadPrivateDsrExport({ body: zip })).key;
      else if (zip.length <= MAX_INLINE_BYTES) content = new Uint8Array(zip);
      else throw new DomainError(503, "storage_unconfigured", "The copy is too large to keep without object storage.");
      const expiresAt = new Date(now.getTime() + DSR_EXPORT_LINK_DAYS * DAY);
      const rows = manifest.entities.reduce((n, x) => n + x.rows, 0);
      await prisma.$transaction([
        prisma.dsrExport.update({ where: { id: job.id }, data: { status: "READY", objectKey, content, sizeBytes: zip.length, manifest: manifest as object, completedAt: new Date(), expiresAt, error: null } }),
        prisma.dataSubjectRequestAction.create({
          data: { requestId: job.requestId, kind: "export_ready", note: `Copy of the data ready: ${rows} record(s) in ${manifest.entities.filter((x) => x.rows).length} type(s), ${manifest.files} stored file(s) listed. Link works until ${expiresAt.toISOString().slice(0, 10)}.`, actorId: "system", createdAt: new Date() },
        }),
      ]);
      out.built++;
    } catch (err) {
      out.failed++;
      logger.error({ err, exportId: job.id }, "dsr_export_failed");
      const message = err instanceof DomainError ? err.message : "The copy could not be built. It will be retried.";
      await prisma.dsrExport.update({ where: { id: job.id }, data: { status: "FAILED", error: message } }).catch(() => undefined);
      await prisma.dsrExport.updateMany({ where: { id: job.id, attempts: { lt: MAX_ATTEMPTS } }, data: { status: "QUEUED" } }).catch(() => undefined);
    }
  }
  if (!opts.requestId) {
    try {
      out.expiredPurged = await purgeExpiredDsrExports(now);
    } catch (err) {
      logger.warn({ err }, "dsr_export_purge_run_failed");
    }
  }
  return out;
}
