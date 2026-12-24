import type { ExceptionSeverity, TicketCategory, TicketStatus } from "@/lib/generated/prisma/client";

/**
 * EXC-001 (L13): routing rules. Pure and client-safe: default severity per
 * category, the SLA per severity, and the resolution types each kind allows.
 */
export const SLA_HOURS: Record<ExceptionSeverity, number> = { CRITICAL: 4, HIGH: 24, MEDIUM: 72, LOW: 168 };

export const SEVERITY_LABEL: Record<ExceptionSeverity, string> = { CRITICAL: "Critical", HIGH: "High", MEDIUM: "Medium", LOW: "Low" };

export const EXCEPTION_RULES: Record<TicketCategory, { severity: ExceptionSeverity; resolutions: readonly string[] }> = {
  INVENTORY_VARIANCE: { severity: "MEDIUM", resolutions: ["WRITE_OFF_LOSS", "GAIN_ADJUSTMENT", "METER_ERROR", "MEASUREMENT_ERROR"] },
  CASH_DISCREPANCY: { severity: "HIGH", resolutions: ["STAFF_RECEIVABLE", "WRITE_OFF", "FOUND"] },
  EQUIPMENT_FAULT: { severity: "MEDIUM", resolutions: ["REPAIRED", "REPLACED", "CALIBRATED"] },
  INCIDENT_REPORT: { severity: "HIGH", resolutions: ["REPORTED_TO_POLICE", "INSURANCE_CLAIM", "CLOSED_NO_ACTION"] },
  OTHER: { severity: "LOW", resolutions: ["RESOLVED", "CLOSED_NO_ACTION"] },
  /** COM-005: an offline client fill that broke its allowance or a check. The money already moved at sync; void or adjust on the client page. */
  OFFLINE_CLIENT_FILL: { severity: "HIGH", resolutions: ["FILL_STANDS", "FILL_VOIDED", "ACCOUNT_ADJUSTED"] },
};

export const RESOLUTION_LABEL: Record<string, string> = {
  WRITE_OFF_LOSS: "Write off as loss",
  GAIN_ADJUSTMENT: "Book the gain",
  METER_ERROR: "Meter error (recalibrate)",
  MEASUREMENT_ERROR: "Measurement error (correct the day)",
  STAFF_RECEIVABLE: "Charge to staff",
  WRITE_OFF: "Write off",
  FOUND: "Cash found",
  REPAIRED: "Repaired",
  REPLACED: "Replaced",
  CALIBRATED: "Calibrated",
  REPORTED_TO_POLICE: "Reported to police",
  INSURANCE_CLAIM: "Insurance claim",
  CLOSED_NO_ACTION: "Closed, no action",
  RESOLVED: "Resolved",
  FILL_STANDS: "Fill stands (checked with station and client)",
  FILL_VOIDED: "Fill voided",
  ACCOUNT_ADJUSTED: "Client account adjusted",
};

/** Statuses an exception can still breach its SLA in. */
export const ACTIVE_EXCEPTION_STATUSES: TicketStatus[] = ["OPEN", "APPROVED", "TRIAGED", "INVESTIGATING"];

export function dueAtFor(severity: ExceptionSeverity, from: Date) {
  return new Date(from.getTime() + SLA_HOURS[severity] * 3_600_000);
}

/** The deadline in force: the stored one, else raised time + the severity's SLA. */
export function effectiveDueAt(t: { dueAt: Date | null; createdAt: Date; severity: ExceptionSeverity }) {
  return t.dueAt ?? dueAtFor(t.severity, t.createdAt);
}

export function isOverdue(t: { dueAt: Date | null; createdAt: Date; severity: ExceptionSeverity; status: TicketStatus }, now: Date) {
  return ACTIVE_EXCEPTION_STATUSES.includes(t.status) && effectiveDueAt(t) < now;
}
