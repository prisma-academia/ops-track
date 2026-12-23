import { describe, expect, it } from "vitest";
import { FLAGS, resolveFlag, type FlagDef } from "@/lib/ops/flags";
import { describeSchedule, nextSlotAt } from "@/lib/jobs/schedule";
import { gateDecision } from "@/lib/tenant/gate";

describe("CON-011 flag resolution", () => {
  const kill: FlagDef = FLAGS.ai;
  const feature: FlagDef = { kind: "feature", label: "x", description: "x", scopes: ["global", "tenant"], default: false };

  it("kill switch: on by default, global off wins, tenant off alone", () => {
    expect(resolveFlag(kill, undefined, undefined)).toBe(true);
    expect(resolveFlag(kill, false, true)).toBe(false);
    expect(resolveFlag(kill, true, false)).toBe(false);
    expect(resolveFlag(kill, undefined, false)).toBe(false);
  });

  it("feature flag: off by default, tenant beats global", () => {
    expect(resolveFlag(feature, undefined, undefined)).toBe(false);
    expect(resolveFlag(feature, true, undefined)).toBe(true);
    expect(resolveFlag(feature, true, false)).toBe(false);
    expect(resolveFlag(feature, false, true)).toBe(true);
  });
});

describe("CON-011 schedule display", () => {
  const now = new Date("2026-12-23T10:05:30Z"); // 11:05 Lagos
  it("next slot for interval and daily jobs (Lagos)", () => {
    expect(nextSlotAt({ kind: "every", minutes: 10 }, now, "Africa/Lagos").toISOString()).toBe("2026-12-23T10:10:00.000Z");
    expect(nextSlotAt({ kind: "daily", at: "23:00" }, now, "Africa/Lagos").toISOString()).toBe("2026-12-23T22:00:00.000Z");
    expect(nextSlotAt({ kind: "daily", at: "06:00" }, now, "Africa/Lagos").toISOString()).toBe("2026-12-24T05:00:00.000Z");
  });
  it("plain words", () => {
    expect(describeSchedule({ kind: "daily", at: "06:00" })).toBe("Daily at 06:00");
    expect(describeSchedule({ kind: "every", minutes: 1 })).toBe("Every minute");
  });
});

describe("CON-011 global maintenance in the tenant gate", () => {
  const open = { status: "ACTIVE", settingsJson: {} };
  it("locks an open workspace with the platform message; suspension still reads as suspension", () => {
    expect(gateDecision(open, "admin", { maintenanceMessage: null })).toBeNull();
    expect(gateDecision(open, "admin", { maintenanceMessage: "Back soon." })).toMatchObject({ status: 503, code: "maintenance_mode", message: "Back soon." });
    expect(gateDecision({ status: "SUSPENDED", settingsJson: {} }, "client", { maintenanceMessage: "Back soon." })).toMatchObject({ code: "tenant_blocked" });
  });
});
