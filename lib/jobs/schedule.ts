/**
 * ARCH-006: pure schedule maths. Times are wall-clock in the business
 * timezone (Africa/Lagos by default, `JOBS_TZ`).
 *
 * - daily "HH:MM": the slot is that local date once the local time has
 *   passed HH:MM (a worker that was down at 06:00 still runs it at 06:40).
 * - every N minutes: the slot is the N-minute bucket since the epoch.
 */
export type Schedule = { kind: "daily"; at: string } | { kind: "every"; minutes: number };

export function jobsTimezone(): string {
  return process.env.JOBS_TZ || "Africa/Lagos";
}

function localParts(now: Date, tz: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return { date: `${get("year")}-${get("month")}-${get("day")}`, minutes: Number(get("hour")) * 60 + Number(get("minute")) };
}

/**
 * CON-011: when the next slot starts (for the console). Daily times use the
 * zone's offset at `now` (Lagos has no daylight saving).
 */
export function nextSlotAt(schedule: Schedule, now: Date, tz = jobsTimezone()): Date {
  if (schedule.kind === "every") {
    const ms = Math.max(1, Math.floor(schedule.minutes)) * 60_000;
    return new Date((Math.floor(now.getTime() / ms) + 1) * ms);
  }
  const [h, min] = schedule.at.split(":").map(Number);
  const target = h * 60 + min;
  const local = localParts(now, tz).minutes;
  const minuteStart = Math.floor(now.getTime() / 60_000) * 60_000;
  const ahead = local < target ? target - local : 24 * 60 - local + target;
  return new Date(minuteStart + ahead * 60_000);
}

/** Plain words for a schedule, e.g. "Daily at 06:00" or "Every 10 minutes". */
export function describeSchedule(schedule: Schedule): string {
  if (schedule.kind === "daily") return `Daily at ${schedule.at}`;
  return schedule.minutes === 1 ? "Every minute" : `Every ${schedule.minutes} minutes`;
}

/** The slot due at `now`, or null when nothing is due yet (daily job before its time). */
export function dueSlot(schedule: Schedule, now: Date, tz = jobsTimezone()): string | null {
  if (schedule.kind === "every") {
    const m = Math.max(1, Math.floor(schedule.minutes));
    return `m${Math.floor(now.getTime() / (m * 60_000))}`;
  }
  const [h, min] = schedule.at.split(":").map(Number);
  const local = localParts(now, tz);
  return local.minutes >= h * 60 + min ? local.date : null;
}
