import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * UX-010: signed document links. Two purposes:
 *
 *  - "verify": printed as a QR code on every PDF. It never expires and opens a
 *    page that confirms the document is genuine (issuer, number, date, total)
 *    and whether it has changed since it was printed (fingerprint).
 *  - "share": a link that downloads the PDF without signing in, for WhatsApp
 *    or e-mail. It expires (7 days by default).
 *
 * Tokens are `<payload>.<signature>`, both base64url; the payload is short
 * JSON so the QR code stays readable on a thermal printout. The key is
 * derived from SESSION_SECRET, so rotating it invalidates every link.
 */
// "delivery" (UX-010 sweep): the fleet delivery invoice or, for a transfer, delivery note.
// "credit_note" (R2-1, FIN-002): a credit note raised on a client invoice.
export const DOCUMENT_KINDS = ["invoice", "receipt", "waybill", "statement", "delivery", "credit_note"] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export type DocumentRef = {
  kind: DocumentKind;
  id: string;
  tenantId: string;
  /** Statement period (YYYY-MM-DD). */
  from?: string;
  to?: string;
};

export type DocumentToken = DocumentRef & { purpose: "verify" | "share"; fingerprint?: string; expiresAt?: number };

export const SHARE_TTL_DAYS = 7;

type Payload = { p: "v" | "s"; k: DocumentKind; i: string; t: string; f?: string; e?: number; a?: string; b?: string };

function key(): string {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET is not set");
  return `documents:${s}`;
}

const sign = (payload: string) => createHmac("sha256", key()).update(payload).digest("base64url").slice(0, 32);

export function signDocumentToken(t: DocumentToken): string {
  const p: Payload = { p: t.purpose === "verify" ? "v" : "s", k: t.kind, i: t.id, t: t.tenantId };
  if (t.fingerprint) p.f = t.fingerprint;
  if (t.expiresAt) p.e = Math.floor(t.expiresAt / 1000);
  if (t.from) p.a = t.from;
  if (t.to) p.b = t.to;
  const body = Buffer.from(JSON.stringify(p)).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** The token's contents when the signature is right and (for share links) it has not expired; otherwise null. */
export function readDocumentToken(token: string, purpose: DocumentToken["purpose"], now = Date.now()): DocumentToken | null {
  const [body, sig, extra] = token.split(".");
  if (!body || !sig || extra !== undefined || body.length > 600) return null;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  let p: Payload;
  try {
    p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Payload;
  } catch {
    return null;
  }
  if (!DOCUMENT_KINDS.includes(p.k) || typeof p.i !== "string" || typeof p.t !== "string") return null;
  if ((p.p === "v" ? "verify" : "share") !== purpose) return null;
  if (purpose === "share" && (!p.e || p.e * 1000 < now)) return null;
  return { purpose, kind: p.k, id: p.i, tenantId: p.t, fingerprint: p.f, expiresAt: p.e ? p.e * 1000 : undefined, from: p.a, to: p.b };
}
