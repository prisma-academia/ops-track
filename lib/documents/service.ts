import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { inTenantContext } from "@/lib/db/page-context";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { hasPermission, PERMISSIONS, type PermissionKey, type TenantActor } from "@/lib/auth/permissions";
import { urls } from "@/lib/hosts";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { toWhatsAppNumber, whatsappAdapter } from "@/lib/comms/whatsapp";
import { zBusinessDate } from "@/lib/shared/time";
import { renderDocument } from "./layout";
import { loadDocument, type VerifyFacts } from "./sources";
import { getComplianceSettings } from "@/lib/platform/settings-compliance";
import { DOCUMENT_KINDS, readDocumentToken, signDocumentToken, type DocumentKind, type DocumentRef } from "./tokens";

/**
 * UX-010 (`todov1/11` §6): one print mechanism. Every document (invoice,
 * fuel receipt, waybill, client statement) is a server-made PDF with a QR
 * code that opens a public verification page, and can be shared as a signed,
 * expiring link by copy, e-mail or WhatsApp (through the adapter, D-08).
 */
export const zDocumentKind = z.enum(DOCUMENT_KINDS);
export const DocumentQuery = z.object({ from: zBusinessDate().optional(), to: zBusinessDate().optional() });

export const ShareInput = z.object({
  channel: z.enum(["link", "email", "whatsapp"]).default("link"),
  /** E-mail address or phone number for the email and whatsapp channels. */
  recipient: z.string().trim().max(200).optional(),
  /** Q29: link lifetime in days; left out = the console setting (Settings → Compliance, 7 by default). */
  ttlDays: z.coerce.number().int().min(1).max(30).optional(),
});

const PERMISSION: Record<DocumentKind, { permission: PermissionKey; module: "STATION" | "FLEET" }> = {
  invoice: { permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  receipt: { permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  statement: { permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
  waybill: { permission: PERMISSIONS.TENANT_WAYBILLS_READ.key, module: "STATION" },
  delivery: { permission: PERMISSIONS.TENANT_FLEET_SALES_READ.key, module: "FLEET" },
  credit_note: { permission: PERMISSIONS.TENANT_CLIENTS_READ.key, module: "STATION" },
};

export function assertMayOpenDocument(actor: TenantActor, kind: DocumentKind) {
  const rule = PERMISSION[kind];
  if (!actor.activeModules.includes(rule.module) || !hasPermission(actor, rule.permission)) throw new DomainError(403, "forbidden", "You don't have permission to open this document.");
}

const DEFAULT_STATEMENT_DAYS = 30;

/** A statement covers a period; other documents ignore it. Default: the last 30 days. */
export function documentRef(tenantId: string, kind: DocumentKind, id: string, period: { from?: string; to?: string } = {}): DocumentRef {
  if (kind !== "statement") return { kind, id, tenantId };
  const to = period.to ?? new Date().toISOString().slice(0, 10);
  const fromDate = new Date(`${to}T00:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - (DEFAULT_STATEMENT_DAYS - 1));
  const from = period.from ?? fromDate.toISOString().slice(0, 10);
  if (from > to) throw new DomainError(400, "validation_error", "The start date must be on or before the end date.");
  return { kind, id, tenantId, from, to };
}

async function tenantSlug(tenantId: string): Promise<string> {
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true } });
  if (!t) throw new DomainError(404, "not_found", "Workspace not found.");
  return t.slug;
}

export const verifyPath = (token: string) => `/verify/${token}`;
export const sharedPath = (token: string) => `/api/tenant/documents/shared/${token}`;

/** The PDF for a document of the tenant bound to the request. */
export async function documentPdf(ref: DocumentRef): Promise<{ pdf: Buffer; filename: string }> {
  const doc = await loadDocument(ref);
  const slug = await tenantSlug(ref.tenantId);
  const verifyToken = signDocumentToken({ ...ref, purpose: "verify", fingerprint: doc.fingerprint });
  const pdf = await renderDocument(doc.model, { verifyUrl: urls.tenant(slug, verifyPath(verifyToken)) });
  return { pdf, filename: doc.filename };
}

export function pdfResponse(pdf: Buffer, filename: string, opts: { inline?: boolean; cache?: "private" | "none" } = {}): Response {
  return new Response(new Uint8Array(pdf), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(pdf.length),
      "Content-Disposition": `${opts.inline ? "inline" : "attachment"}; filename="${filename}"`,
      "Cache-Control": opts.cache === "none" ? "no-store" : "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/** Make a share link (and send it by e-mail or WhatsApp when asked). Audited. */
export async function shareDocument(actor: TenantActor, ref: DocumentRef, input: z.infer<typeof ShareInput>, meta: { ip: string | null; userAgent: string | null }) {
  const doc = await loadDocument(ref);
  const slug = await tenantSlug(ref.tenantId);
  const ttlDays = input.ttlDays ?? (await getComplianceSettings()).shareLinkDays;
  const expiresAt = Date.now() + ttlDays * 86_400_000;
  const shareToken = signDocumentToken({ ...ref, purpose: "share", expiresAt });
  const verifyToken = signDocumentToken({ ...ref, purpose: "verify", fingerprint: doc.fingerprint });
  const url = urls.tenant(slug, sharedPath(shareToken));
  const verifyUrl = urls.tenant(slug, verifyPath(verifyToken));
  const issuer = doc.model.issuer.name;
  const message = `${issuer}: ${doc.facts.title} ${doc.facts.number}${doc.facts.amount ? ` (${doc.facts.amount})` : ""}. Download: ${url} (link valid ${ttlDays} day${ttlDays === 1 ? "" : "s"}).`;

  let sentTo: string | null = null;
  if (input.channel === "email") {
    const to = input.recipient ?? "";
    if (!z.email().safeParse(to).success) throw new DomainError(400, "document_recipient_invalid", "Enter a valid e-mail address.");
    await sendEmail({
      to,
      subject: `${doc.facts.title} ${doc.facts.number} from ${issuer}`,
      html: notificationEmail({
        title: `${doc.facts.title} ${doc.facts.number}`,
        body: `${issuer} has shared a document with you.${doc.facts.amount ? `\nAmount: ${doc.facts.amount}.` : ""}\nThe link works for ${ttlDays} day${ttlDays === 1 ? "" : "s"}. The QR code on the PDF lets anyone check it is genuine.`,
        moduleLabel: "Document",
        brand: { companyName: issuer },
        action: { label: "Download the PDF", url },
      }),
    });
    sentTo = to;
  } else if (input.channel === "whatsapp") {
    const to = toWhatsAppNumber(input.recipient);
    if (!to) throw new DomainError(400, "document_recipient_invalid", "Enter a valid phone number.");
    const adapter = whatsappAdapter();
    if (!adapter) throw new DomainError(503, "whatsapp_not_configured", "WhatsApp is not set up for this workspace yet. Copy the link instead.");
    await adapter.sendText(to, message);
    sentTo = to;
  }

  await audit({
    actorType: "TENANT_USER",
    actorId: actor.userId,
    action: "document.share",
    tenantId: actor.tenantId,
    targetType: ref.kind,
    targetId: ref.id,
    after: { channel: input.channel, to: sentTo, expiresAt: new Date(expiresAt).toISOString(), from: ref.from ?? null, toDate: ref.to ?? null },
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return { url, verifyUrl, expiresAt: new Date(expiresAt).toISOString(), message, channel: input.channel, sentTo };
}

/** Public: the PDF behind a share link, or null when the link is wrong, expired or the record is gone. */
export async function sharedDocumentPdf(token: string): Promise<{ pdf: Buffer; filename: string } | null> {
  const t = readDocumentToken(token, "share");
  if (!t) return null;
  return inTenantContext(t.tenantId, async () => {
    try {
      return await documentPdf(t);
    } catch (e) {
      if (e instanceof DomainError && (e.status === 404 || e.status === 409)) return null;
      throw e;
    }
  });
}

export type VerifyResult =
  | { state: "invalid" }
  | { state: "missing"; issuer: string | null }
  | { state: "genuine" | "changed"; issuer: string; facts: VerifyFacts };

/** Public: is the document behind a printed QR code genuine, and unchanged since printing? */
export async function verifyDocument(token: string): Promise<VerifyResult> {
  const t = readDocumentToken(token, "verify");
  if (!t) return { state: "invalid" };
  const tenant = await prisma.tenant.findUnique({ where: { id: t.tenantId }, select: { name: true } });
  if (!tenant) return { state: "invalid" };
  return inTenantContext(t.tenantId, async (): Promise<VerifyResult> => {
    try {
      const doc = await loadDocument(t);
      return { state: t.fingerprint && t.fingerprint !== doc.fingerprint ? "changed" : "genuine", issuer: tenant.name, facts: doc.facts };
    } catch (e) {
      if (e instanceof DomainError && (e.status === 404 || e.status === 409)) return { state: "missing", issuer: tenant.name };
      throw e;
    }
  });
}
