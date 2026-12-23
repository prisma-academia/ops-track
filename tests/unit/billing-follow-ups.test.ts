import { describe, expect, it } from "vitest";
import { dueMilestone, FOLLOW_UPS } from "@/lib/billing/follow-ups";

const DAY = 86_400_000;
const anchor = new Date("2027-01-10T06:00:00Z");
const at = (days: number) => new Date(anchor.getTime() + days * DAY);

describe("BIL-013 follow-up milestones", () => {
  it("is quiet before the first milestone", () => {
    expect(dueMilestone(anchor, FOLLOW_UPS.win_back, at(6.9))).toBeNull();
  });

  it("picks the latest milestone that is due", () => {
    expect(dueMilestone(anchor, FOLLOW_UPS.trial_expired_reminder, at(7.5))).toBe(7);
    expect(dueMilestone(anchor, FOLLOW_UPS.suspended_reminder, at(14.2))).toBe(14);
  });

  it("skips a milestone that is more than two days late (no burst after an outage)", () => {
    expect(dueMilestone(anchor, FOLLOW_UPS.win_back, at(12))).toBeNull();
    expect(dueMilestone(anchor, FOLLOW_UPS.win_back, at(30.5))).toBe(30);
  });

  it("handles offsets before the anchor (renewal and deletion warnings)", () => {
    expect(dueMilestone(anchor, FOLLOW_UPS.deletion_warning, at(-8))).toBeNull();
    expect(dueMilestone(anchor, FOLLOW_UPS.deletion_warning, at(-6.5))).toBe(-7);
    expect(dueMilestone(anchor, FOLLOW_UPS.deletion_warning, at(-0.5))).toBe(-1);
    expect(dueMilestone(anchor, FOLLOW_UPS.renewal_reminder, at(-3))).toBe(-3);
  });
});
