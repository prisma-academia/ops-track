import { sameKey } from "@/lib/fleet/master-data";

/**
 * DM-004: the dedupe assistant. Pure functions, so the rules are easy to test
 * and the same logic serves the backfill preview and the review screen.
 *
 * A pair is suggested when a strong identifier matches (TIN, RC number) or
 * when name, phone and email evidence add up. Two different TINs on both
 * sides veto the pair: they are different legal entities whatever the name.
 * Nothing merges by itself; a person confirms every suggestion.
 */

const FILLER = new Set([
  "ltd", "limited", "plc", "nig", "nigeria", "the", "and", "co", "company", "enterprise", "enterprises", "ent", "ventures", "venture",
  "int", "intl", "international", "global", "services", "service", "group", "holdings", "inc", "llc", "rc", "bn", "mr", "mrs", "alhaji", "alh", "chief", "dr",
]);

/** Lower case, accents and punctuation dropped, company filler words removed ("Acme Nig. Ltd" → "acme"). */
export function partyMatchKey(name: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  const kept = words.filter((w) => !FILLER.has(w));
  return (kept.length ? kept : words).join(" ");
}

/** The last 10 digits, so "0803 123 4567", "+234 803 123 4567" and "2348031234567" match. Null under 7 digits. */
export function phoneKey(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D+/g, "");
  if (digits.length < 7) return null;
  return digits.slice(-10);
}

/** TIN and RC numbers compared without spaces, dashes or an "RC" prefix. */
export function idKey(value: string | null | undefined): string | null {
  const v = (value ?? "").toUpperCase().replace(/^\s*(RC|BN)\s*/, "").replace(/[^A-Z0-9]+/g, "");
  return v.length >= 4 ? v : null;
}

export function emailKey(email: string | null | undefined): string | null {
  const v = (email ?? "").trim().toLowerCase();
  return v.includes("@") ? v : null;
}

export type DedupeParty = {
  id: string;
  legalName: string;
  tradingName?: string | null;
  matchKey: string;
  tin?: string | null;
  rcNumber?: string | null;
  phoneKey?: string | null;
  email?: string | null;
};

export type DuplicateReason = "same_tin" | "same_rc_number" | "same_name" | "similar_name" | "same_phone" | "same_email";

export const REASON_LABEL: Record<DuplicateReason, string> = {
  same_tin: "Same TIN",
  same_rc_number: "Same RC number",
  same_name: "Same name",
  similar_name: "Similar name",
  same_phone: "Same phone",
  same_email: "Same email",
};

export type DuplicateSuggestion = { aId: string; bId: string; score: number; reasons: DuplicateReason[] };

/** Below this a pair is not shown. */
export const SUGGEST_THRESHOLD = 60;

function names(p: DedupeParty): string[] {
  const keys = [p.matchKey];
  if (p.tradingName) keys.push(partyMatchKey(p.tradingName));
  return [...new Set(keys.filter(Boolean))];
}

/** How sure we are that two parties are one (0-100), and why. */
export function scorePair(a: DedupeParty, b: DedupeParty): { score: number; reasons: DuplicateReason[] } {
  const reasons: DuplicateReason[] = [];
  const tinA = idKey(a.tin), tinB = idKey(b.tin);
  if (tinA && tinB && tinA !== tinB) return { score: 0, reasons: [] };
  if (tinA && tinA === tinB) reasons.push("same_tin");
  const rcA = idKey(a.rcNumber), rcB = idKey(b.rcNumber);
  if (rcA && rcB && rcA !== rcB) return { score: 0, reasons: [] };
  if (rcA && rcA === rcB) reasons.push("same_rc_number");

  const na = names(a), nb = names(b);
  if (na.some((x) => nb.includes(x))) reasons.push("same_name");
  else if (na.some((x) => nb.some((y) => sameKey(x, y)))) reasons.push("similar_name");
  if (a.phoneKey && a.phoneKey === b.phoneKey) reasons.push("same_phone");
  const ea = emailKey(a.email), eb = emailKey(b.email);
  if (ea && ea === eb) reasons.push("same_email");

  const base: Record<DuplicateReason, number> = { same_tin: 100, same_rc_number: 95, same_name: 75, similar_name: 55, same_phone: 60, same_email: 60 };
  if (!reasons.length) return { score: 0, reasons };
  const top = Math.max(...reasons.map((r) => base[r]));
  const score = Math.min(100, top + 10 * (reasons.length - 1));
  return { score, reasons };
}

const pairKey = (x: string, y: string) => (x < y ? `${x}|${y}` : `${y}|${x}`);

/**
 * Candidate pairs, best first. Parties are only compared within a block
 * (same identifier, phone, email or the first three letters of a name key), so
 * thousands of parties don't mean millions of comparisons.
 */
export function findDuplicates(parties: DedupeParty[], dismissed: Iterable<[string, string]> = [], limit = 200): DuplicateSuggestion[] {
  const skip = new Set([...dismissed].map(([x, y]) => pairKey(x, y)));
  const blocks = new Map<string, DedupeParty[]>();
  const add = (k: string | null, p: DedupeParty) => {
    if (!k) return;
    const list = blocks.get(k);
    if (list) list.push(p);
    else blocks.set(k, [p]);
  };
  for (const p of parties) {
    add(idKey(p.tin) && `t:${idKey(p.tin)}`, p);
    add(idKey(p.rcNumber) && `r:${idKey(p.rcNumber)}`, p);
    add(p.phoneKey ? `p:${p.phoneKey}` : null, p);
    add(emailKey(p.email) && `e:${emailKey(p.email)}`, p);
    for (const n of names(p)) add(`n:${n.slice(0, 3)}`, p);
  }
  const seen = new Set<string>();
  const out: DuplicateSuggestion[] = [];
  for (const list of blocks.values()) {
    if (list.length < 2 || list.length > 400) continue; // a huge block is noise ("the", a shared office phone)
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i], b = list[j];
        if (a.id === b.id) continue;
        const key = pairKey(a.id, b.id);
        if (seen.has(key) || skip.has(key)) continue;
        seen.add(key);
        const { score, reasons } = scorePair(a, b);
        if (score >= SUGGEST_THRESHOLD) out.push({ aId: a.id < b.id ? a.id : b.id, bId: a.id < b.id ? b.id : a.id, score, reasons });
      }
    }
  }
  return out.sort((x, y) => y.score - x.score || x.aId.localeCompare(y.aId)).slice(0, limit);
}
