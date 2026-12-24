import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { isValidSlug, RESERVED_SLUGS } from "@/lib/auth/context";

/** Archived workspaces keep their address for this long before it can be taken again. */
export const SLUG_QUARANTINE_DAYS = 90;

export type SlugReason = "missing" | "reserved" | "blocked" | "review" | "invalid" | "taken" | "quarantined";

/**
 * `review` (console only): the address is free but looks like a brand or an
 * official name, so staff should check the customer owns that name first.
 */
export type SlugCheck = { slug: string; available: boolean; reason?: SlugReason; review?: boolean };

/**
 * SEC-016: words that make an address look official or like someone else's
 * brand (phishing on our apex domain). Self-serve sign-up refuses them; staff
 * can still create the workspace from the console after checking the
 * customer (the manual review). Terms of 5+ letters match anywhere in the
 * address; shorter ones only as a whole hyphen-separated part. Extend with
 * SIGNUP_REVIEW_SLUG_TERMS (comma separated).
 */
const REVIEW_TERMS = [
  // our own names and official-sounding words
  "opstrack", "yusr", "official", "secure", "verify", "verification", "signin", "login", "logon", "password",
  "account", "support", "helpdesk", "customercare", "billing", "payment", "payments", "refund", "wallet",
  "bank", "banking", "gov", "govt", "government", "federal", "ministry", "police", "customs",
  // regulators and large brands in the fuel trade
  "nnpc", "nmdpra", "dpr", "ipman", "majors", "totalenergies", "mobil", "oando", "conoil", "ardova",
  "forte", "dangote", "shell", "chevron", "exxon", "agip", "eterna", "rainoil", "matrix",
];

function reviewTerms(): string[] {
  const extra = (process.env.SIGNUP_REVIEW_SLUG_TERMS ?? "").split(/[\s,]+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  return [...REVIEW_TERMS, ...extra];
}

/** The term that makes `slug` brand-like, or null. */
export function brandLikeTerm(slug: string): string | null {
  const parts = new Set(slug.split("-"));
  const joined = slug.replace(/-/g, "");
  for (const t of reviewTerms()) {
    if (t.length >= 5 ? joined.includes(t) : parts.has(t)) return t;
  }
  return null;
}

/**
 * DOM-003 / SS-002 / SEC-016: can this workspace address be used now? Shared
 * by the console (`selfServe: false`) and the sign-up wizard (`selfServe: true`).
 * Blocked addresses (the console's reserved list, ReservedSlug) are refused
 * everywhere; brand-like ones are refused for self-serve and flagged for staff.
 */
export async function checkSlug(raw: string, now = Date.now(), opts: { selfServe?: boolean } = {}): Promise<SlugCheck> {
  const slug = raw.trim().toLowerCase();
  if (!slug) return { slug, available: false, reason: "missing" };
  if (RESERVED_SLUGS.has(slug)) return { slug, available: false, reason: "reserved" };
  if (!isValidSlug(slug)) return { slug, available: false, reason: "invalid" };
  const [blocked, existing] = await Promise.all([
    prisma.reservedSlug.findUnique({ where: { slug }, select: { slug: true } }),
    prisma.tenant.findUnique({ where: { slug }, select: { status: true, archivedAt: true } }),
  ]);
  if (blocked) return { slug, available: false, reason: "blocked" };
  const review = brandLikeTerm(slug) !== null;
  if (existing) {
    if (!(existing.status === "ARCHIVED" && existing.archivedAt)) return { slug, available: false, reason: "taken" };
    const cutoff = existing.archivedAt.getTime() + SLUG_QUARANTINE_DAYS * 86_400_000;
    if (now < cutoff) return { slug, available: false, reason: "quarantined" };
  }
  if (review && opts.selfServe) return { slug, available: false, reason: "review" };
  return review ? { slug, available: true, review: true } : { slug, available: true };
}

const REFUSAL: Record<Exclude<SlugReason, "missing">, { status: number; code: "invalid_slug" | "slug_taken" | "slug_quarantined" | "slug_needs_review"; message: string }> = {
  invalid: { status: 400, code: "invalid_slug", message: "Slug is reserved or invalid." },
  reserved: { status: 400, code: "invalid_slug", message: "Slug is reserved or invalid." },
  blocked: { status: 400, code: "invalid_slug", message: "This address is reserved. Pick another one." },
  taken: { status: 409, code: "slug_taken", message: "Slug already in use." },
  quarantined: { status: 409, code: "slug_quarantined", message: "Slug is quarantined." },
  review: {
    status: 409,
    code: "slug_needs_review",
    message: "This address looks like a brand or an official name, so our team sets it up by hand. Pick another address, or ask us for this one.",
  },
};

/** SEC-016: throw the right error unless the address can be used (every workspace-creating route calls this). */
export async function assertSlugUsable(raw: string, opts: { selfServe: boolean }): Promise<string> {
  const r = await checkSlug(raw, Date.now(), opts);
  if (r.available) return r.slug;
  const refusal = REFUSAL[r.reason === "missing" || !r.reason ? "invalid" : r.reason];
  throw new DomainError(refusal.status, refusal.code, refusal.message);
}

/** A slug made from a company name: "Acme Oil & Gas Ltd." → "acme-oil-gas". */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(limited|ltd|plc|nig|nigeria|enterprises?|ventures?|company|co|inc)\b\.?/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
}

/** Up to `max` free alternatives when the wanted slug is taken (name-based first, then numbered). */
export async function suggestSlugs(wanted: string, name: string | undefined, max = 3): Promise<string[]> {
  const base = (slugFromName(name ?? "") || wanted).slice(0, 28).replace(/-+$/g, "");
  const candidates = [...new Set([base, `${base}-ng`, `${base}-energy`, `${base}-oil`, ...[2, 3, 4, 5, 6].map((n) => `${base}${n}`)])]
    .filter((s) => s !== wanted && s.length >= 3 && s.length <= 32);
  const out: string[] = [];
  for (const c of candidates) {
    if (out.length >= max) break;
    if ((await checkSlug(c, Date.now(), { selfServe: true })).available) out.push(c);
  }
  return out;
}
