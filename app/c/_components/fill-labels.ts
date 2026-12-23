/**
 * COM-002: plain words for a fill's status in the client portal (never the raw
 * enum). An approval request that ran out of time is stored as CANCELLED with
 * an "Expired" note (lib/commercial/fill-approval.ts expireStaleApprovals).
 */
export const FILL_EXPIRED_NOTE_PREFIX = "Expired";

const LABEL: Record<string, string> = {
  PENDING_APPROVAL: "Waiting for your approval",
  APPROVED: "Approved, not yet pumped",
  DISPENSED: "Fuelled",
  CANCELLED: "Cancelled",
  VOIDED: "Reversed (money returned)",
};

export function fillStatusLabel(status: string, note?: string | null): string {
  if (status === "CANCELLED" && note?.startsWith(FILL_EXPIRED_NOTE_PREFIX)) return "Expired";
  return LABEL[status] ?? status.replace(/_/g, " ").toLowerCase().replace(/^./, (c) => c.toUpperCase());
}

/** The tone key for StatusBadge: an expired request reads as EXPIRED. */
export function fillStatusTone(status: string, note?: string | null): string {
  return status === "CANCELLED" && note?.startsWith(FILL_EXPIRED_NOTE_PREFIX) ? "EXPIRED" : status;
}
