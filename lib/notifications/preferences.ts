import { z } from "zod";

/**
 * NOT-003 (US-15.1): what reaches each person, and when. In-app always
 * delivers (it is the inbox record), so nothing can be fully muted. Email and
 * push are per category: announcements (sent by a colleague) and alerts
 * (system notices: billing, expiring documents). Quiet hours hold back
 * announcement pushes; alerts still push.
 *
 * NOT-004 follow-up: SMS and WhatsApp have their own switch per category.
 * Left unset they follow the push switch (how it worked before they existed).
 * Quiet hours also hold back announcement SMS and WhatsApp.
 */
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24-hour).");
const channelPrefs = z.object({ email: z.boolean(), push: z.boolean(), sms: z.boolean().optional(), whatsapp: z.boolean().optional() });
export const NotificationPrefs = z.object({
  announcements: channelPrefs,
  alerts: channelPrefs,
  quietHours: z.object({ start: time, end: time }).nullable(),
});
export type NotificationPrefs = z.infer<typeof NotificationPrefs>;
export type Category = "announcements" | "alerts";

export const DEFAULT_PREFS: NotificationPrefs = {
  announcements: { email: true, push: true },
  alerts: { email: true, push: true },
  quietHours: null,
};

/** Stored JSON → preferences, falling back to defaults for anything missing or malformed. */
export function readPrefs(stored: unknown): NotificationPrefs {
  const parsed = NotificationPrefs.partial().safeParse(stored ?? {});
  if (!parsed.success) return DEFAULT_PREFS;
  return { ...DEFAULT_PREFS, ...Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== undefined)) } as NotificationPrefs;
}

/** A message sent by a colleague is an announcement; one with no sender is a system alert. */
export const categoryOf = (message: { createdById: string | null }): Category => (message.createdById ? "announcements" : "alerts");

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Whether `now` (in `timeZone`) falls in the quiet window; windows may cross midnight. */
export function inQuietHours(prefs: NotificationPrefs, now: Date, timeZone: string): boolean {
  const q = prefs.quietHours;
  if (!q || q.start === q.end) return false;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const at = Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
  const start = minutes(q.start);
  const end = minutes(q.end);
  return start < end ? at >= start && at < end : at >= start || at < end;
}

export function wantsEmail(prefs: NotificationPrefs, category: Category) {
  return prefs[category].email;
}

export function wantsPush(prefs: NotificationPrefs, category: Category, now: Date, timeZone: string) {
  if (!prefs[category].push) return false;
  return category === "alerts" || !inQuietHours(prefs, now, timeZone);
}

export type PhoneChannel = "sms" | "whatsapp";

/** NOT-004: the SMS or WhatsApp switch for a category; unset follows the push switch. */
export function phoneSwitch(prefs: NotificationPrefs, category: Category, channel: PhoneChannel): boolean {
  return prefs[category][channel] ?? prefs[category].push;
}

/** Why a phone message is not sent to this person (null = send). Quiet hours hold announcements only. */
export function phoneOptOut(prefs: NotificationPrefs, category: Category, channel: PhoneChannel, now: Date, timeZone: string): "off" | "quiet" | null {
  if (!phoneSwitch(prefs, category, channel)) return "off";
  if (category === "announcements" && inQuietHours(prefs, now, timeZone)) return "quiet";
  return null;
}
