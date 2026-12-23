import { prisma } from "@/lib/db/client";
import { isValidSlug, RESERVED_SLUGS } from "@/lib/auth/context";

/** Archived workspaces keep their address for this long before it can be taken again. */
export const SLUG_QUARANTINE_DAYS = 90;

export type SlugCheck = { slug: string; available: boolean; reason?: "missing" | "reserved" | "invalid" | "taken" | "quarantined" };

/** DOM-003 / SS-002: can this workspace address be used now? Shared by the console and the sign-up wizard. */
export async function checkSlug(raw: string, now = Date.now()): Promise<SlugCheck> {
  const slug = raw.trim().toLowerCase();
  if (!slug) return { slug, available: false, reason: "missing" };
  if (RESERVED_SLUGS.has(slug)) return { slug, available: false, reason: "reserved" };
  if (!isValidSlug(slug)) return { slug, available: false, reason: "invalid" };
  const existing = await prisma.tenant.findUnique({ where: { slug }, select: { status: true, archivedAt: true } });
  if (!existing) return { slug, available: true };
  if (existing.status === "ARCHIVED" && existing.archivedAt) {
    const cutoff = existing.archivedAt.getTime() + SLUG_QUARANTINE_DAYS * 86_400_000;
    return now < cutoff ? { slug, available: false, reason: "quarantined" } : { slug, available: true };
  }
  return { slug, available: false, reason: "taken" };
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
    if ((await checkSlug(c)).available) out.push(c);
  }
  return out;
}
