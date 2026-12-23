/**
 * INV-001 (US-5.1, L6 Dispatched → Arrived): the checks a station makes when
 * a truck arrives, before any discharge dip. Every check must be answered
 * (yes or no); a "no" doesn't stop the receipt, but it needs a note saying
 * what was wrong and it raises an exception. At least one arrival photo is
 * needed when private storage is set up. Pure: no database.
 */
export type ArrivalAnswers = {
  truckNumberVerified?: boolean | null;
  driverVerified?: boolean | null;
  waybillVerified?: boolean | null;
  sealIntact?: boolean | null;
};

export type ArrivalAssessment = {
  /** Checks with no answer. */
  missing: string[];
  /** Checks answered "no". */
  failed: string[];
  error: { code: "arrival_checks_incomplete" | "arrival_notes_required"; message: string } | null;
};

export const ARRIVAL_CHECKS: Array<{ key: keyof ArrivalAnswers; label: string }> = [
  { key: "truckNumberVerified", label: "truck plate" },
  { key: "driverVerified", label: "driver" },
  { key: "waybillVerified", label: "waybill document" },
  { key: "sealIntact", label: "seals" },
];

const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function assessArrival(i: ArrivalAnswers & { photos: number; photosRequired: boolean; notes?: string | null }): ArrivalAssessment {
  const missing = ARRIVAL_CHECKS.filter((c) => typeof i[c.key] !== "boolean").map((c) => c.label);
  const failed = ARRIVAL_CHECKS.filter((c) => i[c.key] === false).map((c) => c.label);
  if (i.photosRequired && i.photos < 1) missing.push("an arrival photo");
  if (missing.length) {
    return { missing, failed, error: { code: "arrival_checks_incomplete", message: `Check ${list(missing)} before confirming arrival.` } };
  }
  if (failed.length && (i.notes ?? "").trim().length < 5) {
    return { missing, failed, error: { code: "arrival_notes_required", message: `Say what was wrong with the ${list(failed)}.` } };
  }
  return { missing, failed, error: null };
}

/** Seal numbers as typed: trimmed, upper case, no blanks or repeats. */
export function normaliseSeals(seals: readonly string[] | null | undefined): string[] {
  return [...new Set((seals ?? []).map((s) => s.trim().toUpperCase()).filter(Boolean))].slice(0, 12);
}
