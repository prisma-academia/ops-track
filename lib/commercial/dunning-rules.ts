/**
 * FIN-003 (W6): collections rules. Pure and client-safe.
 * Reminders go at 1, 7 and 14 days past due; a client goes on credit hold
 * once any invoice is HOLD_AFTER_DAYS past due (D-64), and comes off it when
 * none is.
 */
export const REMINDER_DAYS = [1, 7, 14] as const;
export const HOLD_AFTER_DAYS = 7;
const DAY = 86_400_000;

export const daysPastDue = (dueAt: Date, now: Date) => Math.floor((now.getTime() - dueAt.getTime()) / DAY);

/** How many reminders should have gone out by now (0–3). */
export function reminderStage(dueAt: Date, now: Date) {
  const d = daysPastDue(dueAt, now);
  return REMINDER_DAYS.filter((t) => d >= t).length;
}

export function shouldHold(openDueDates: Date[], now: Date) {
  return openDueDates.some((d) => daysPastDue(d, now) >= HOLD_AFTER_DAYS);
}
