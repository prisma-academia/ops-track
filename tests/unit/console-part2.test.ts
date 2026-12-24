import { describe, expect, it } from "vitest";
import { FLAGS, resolveFlag, type FlagDef } from "@/lib/ops/flags";
import { formatDaysLeft, formatTemplateDate } from "@/lib/comms/locale-format";
import { diffLines, hasChanges } from "@/lib/shared/text-diff";
import { maskEmail } from "@/lib/shared/mask";

// Written for CON-007 / CON-011 / CON-012 part 2; not run yet (owner asked to skip testing for now).

describe("CON-011 plan-scoped flags", () => {
  const kill: FlagDef = FLAGS.payments;
  const feature: FlagDef = { kind: "feature", label: "x", description: "x", scopes: ["global", "plan", "tenant"], default: false };

  it("kill switch: off at the plan level wins over tenant on", () => {
    expect(resolveFlag(kill, undefined, undefined, undefined)).toBe(true);
    expect(resolveFlag(kill, undefined, true, false)).toBe(false);
    expect(resolveFlag(kill, true, undefined, true)).toBe(true);
  });

  it("feature flag: tenant beats plan beats global", () => {
    expect(resolveFlag(feature, true, undefined, false)).toBe(false);
    expect(resolveFlag(feature, false, undefined, true)).toBe(true);
    expect(resolveFlag(feature, false, true, false)).toBe(true);
  });
});

describe("CON-007 values per language", () => {
  const d = new Date("2027-01-15T10:00:00Z");
  it("English keeps the built-in wording", () => {
    expect(formatTemplateDate(d, "en")).toBe(d.toDateString());
    expect(formatDaysLeft(1, "en")).toBe("1 day");
    expect(formatDaysLeft(3, "en")).toBe("3 days");
  });
  it("other languages get their own words", () => {
    expect(formatDaysLeft(3, "ha")).toBe("kwana 3");
    expect(formatTemplateDate(d, "yo")).not.toBe(d.toDateString());
    expect(formatTemplateDate(null, "ha")).toBe("");
    expect(formatDaysLeft(undefined, "ig")).toBe("");
  });
});

describe("CON-007 version diff", () => {
  it("marks added and removed lines", () => {
    const ops = diffLines("a\nb\nc", "a\nB\nc");
    expect(ops.map((o) => o.kind)).toEqual(["same", "removed", "added", "same"]);
    expect(hasChanges(diffLines("x", "x"))).toBe(false);
    expect(diffLines(null, "new")).toEqual([{ kind: "added", text: "new" }]);
  });
});

describe("CON-012 masking", () => {
  it("masks customer e-mails", () => {
    expect(maskEmail("amina@example.com")).toBe("a****@example.com");
    expect(maskEmail("x")).toBe("**");
  });
});
