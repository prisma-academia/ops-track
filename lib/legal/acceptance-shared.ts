import type { LegalDoc } from "@/lib/platform/console-settings-shared";

/** CON-014: legal acceptance shapes, safe for client components (no database). */

/**
 * Q28 (owner decision 2026-12-24): a new version in force only shows a banner
 * for this many days. After that the owner must accept it before billing or
 * settings open again (lib/legal/gate.ts). The default; the console setting
 * `legalGraceDays` (Settings → Compliance) is what applies.
 */
export const LEGAL_ACCEPTANCE_GRACE_DAYS = 30;

/** The day (YYYY-MM-DD, UTC) acceptance becomes required: effectiveFrom + the grace period. */
export function acceptanceRequiredFrom(effectiveFrom: string, graceDays = LEGAL_ACCEPTANCE_GRACE_DAYS): string {
  const d = new Date(`${effectiveFrom}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + graceDays);
  return d.toISOString().slice(0, 10);
}

export type LegalStatusItem = {
  document: LegalDoc;
  label: string;
  version: string;
  effectiveFrom: string;
  url: string | null;
  note: string | null;
  accepted: boolean;
  acceptedAt: string | null;
  /** Published for a later date: can be accepted ahead of time. */
  upcoming: boolean;
  /** Q28: from this day (YYYY-MM-DD) billing and settings wait for acceptance. */
  requiredFrom: string;
  /** Q28: in force, not accepted and past the grace period. */
  overdue: boolean;
};
export type LegalStatus = {
  canAccept: boolean;
  pending: number;
  items: LegalStatusItem[];
  /** Q28: the earliest day a pending version becomes required (null when nothing is pending). */
  requiredFrom: string | null;
  /** Q28: the owner must accept before billing or settings open (some pending version is overdue). */
  blocking: boolean;
};

/**
 * Q28 follow-up: the API routes behind the same gate as the billing and
 * settings pages. Changes (POST, PUT, PATCH, DELETE) through them are refused
 * for an owner past the grace period with 403 `legal_acceptance_required`;
 * reads stay open, because other pages read settings too. Workspace export and
 * deletion stay open (a person's own data and leaving are never held back).
 */
export const LEGAL_GATED_API_PREFIXES = ["/api/tenant/billing", "/api/tenant/settings", "/api/tenant/policy", "/api/tenant/workspace/modules"] as const;

export function legalGatedApiPath(path: string | null | undefined): boolean {
  if (!path) return false;
  return LEGAL_GATED_API_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`));
}
