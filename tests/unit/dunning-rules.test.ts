import { describe, expect, it } from "vitest";
import { reminderStage, shouldHold } from "@/lib/commercial/dunning-rules";

const due = new Date("2026-12-01T00:00:00Z");
const at = (days: number) => new Date(due.getTime() + days * 86_400_000);

describe("FIN-003 dunning rules", () => {
  it("reminders at 1, 7 and 14 days past due", () => {
    expect([0, 1, 6, 7, 13, 14, 40].map((d) => reminderStage(due, at(d)))).toEqual([0, 1, 1, 2, 2, 3, 3]);
  });
  it("credit hold from 7 days past due", () => {
    expect(shouldHold([due], at(6))).toBe(false);
    expect(shouldHold([at(10), due], at(7))).toBe(true);
    expect(shouldHold([], at(30))).toBe(false);
  });
});
