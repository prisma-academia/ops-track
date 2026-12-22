import { describe, expect, it } from "vitest";
import { categoryOf, DEFAULT_PREFS, inQuietHours, readPrefs, wantsEmail, wantsPush } from "@/lib/notifications/preferences";

const LAGOS = "Africa/Lagos"; // UTC+1
const at = (utc: string) => new Date(`2026-12-22T${utc}:00Z`);

describe("NOT-003 notification preferences", () => {
  it("falls back to defaults", () => {
    expect(readPrefs(null)).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ bogus: 1 })).toEqual(DEFAULT_PREFS);
    expect(readPrefs({ announcements: { email: false, push: true } }).announcements.email).toBe(false);
    expect(readPrefs({ quietHours: { start: "25:00", end: "06:00" } })).toEqual(DEFAULT_PREFS);
  });

  it("quiet hours cross midnight in the user's time zone", () => {
    const p = { ...DEFAULT_PREFS, quietHours: { start: "22:00", end: "06:00" } };
    expect(inQuietHours(p, at("21:30"), LAGOS)).toBe(true); // 22:30 Lagos
    expect(inQuietHours(p, at("04:59"), LAGOS)).toBe(true); // 05:59
    expect(inQuietHours(p, at("05:00"), LAGOS)).toBe(false); // 06:00
    expect(inQuietHours(p, at("12:00"), LAGOS)).toBe(false);
    expect(inQuietHours({ ...p, quietHours: { start: "13:00", end: "14:00" } }, at("12:30"), LAGOS)).toBe(true);
  });

  it("holds back announcement pushes in quiet hours, never alerts", () => {
    const p = { ...DEFAULT_PREFS, quietHours: { start: "22:00", end: "06:00" } };
    expect(wantsPush(p, "announcements", at("23:00"), LAGOS)).toBe(false);
    expect(wantsPush(p, "alerts", at("23:00"), LAGOS)).toBe(true);
    expect(wantsPush({ ...p, alerts: { email: true, push: false } }, "alerts", at("12:00"), LAGOS)).toBe(false);
    expect(wantsEmail({ ...p, announcements: { email: false, push: true } }, "announcements")).toBe(false);
    expect(categoryOf({ createdById: null })).toBe("alerts");
    expect(categoryOf({ createdById: "u1" })).toBe("announcements");
  });
});
