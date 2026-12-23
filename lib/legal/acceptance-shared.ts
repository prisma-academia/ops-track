import type { LegalDoc } from "@/lib/platform/console-settings-shared";

/** CON-014: legal acceptance shapes, safe for client components (no database). */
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
};
export type LegalStatus = { canAccept: boolean; pending: number; items: LegalStatusItem[] };
