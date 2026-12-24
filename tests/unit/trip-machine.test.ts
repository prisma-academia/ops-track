import { describe, expect, it } from "vitest";
import { milestoneUpdate, statusStamps, tripAction, tripFleetSettings, tripMachine } from "@/lib/fleet/trip";
import { defaultFleetSettings } from "@/lib/fleet/fleet-settings";

const code = (fn: () => unknown) => { try { fn(); return "ok"; } catch (e) { return (e as { code: string }).code; } };
const t = (s: string) => new Date(`2026-12-22T${s}:00Z`);

describe("FLT-002 trip machine", () => {
  it("allows only the L8 status changes", () => {
    expect(tripMachine.contract()).toEqual([
      { action: "complete", from: ["IN_TRANSIT"], to: "COMPLETED" },
      { action: "lose", from: ["IN_TRANSIT"], to: "LOSS" },
      { action: "cancel", from: ["IN_TRANSIT"], to: "CANCELLED" },
      { action: "reopen", from: ["COMPLETED", "LOSS"], to: "IN_TRANSIT" },
    ]);
    expect(tripAction("IN_TRANSIT", "COMPLETED")).toBe("complete");
    expect(tripAction("COMPLETED", "COMPLETED")).toBeNull();
    expect(code(() => tripAction("COMPLETED", "CANCELLED"))).toBe("invalid_transition");
    expect(code(() => tripAction("CANCELLED", "IN_TRANSIT"))).toBe("invalid_transition");
    expect(statusStamps("IN_TRANSIT", t("10:00"))).toEqual({ completedAt: null, arrivedAt: null });
  });
  it("records milestones in order, never in the future, only in transit", () => {
    const trip = { status: "IN_TRANSIT" as const, loadedAt: null, departedAt: t("09:00"), arrivedAt: null };
    expect(milestoneUpdate(trip, "LOADED", t("08:00"), t("12:00"))).toEqual({ loadedAt: t("08:00") });
    expect(code(() => milestoneUpdate(trip, "LOADED", t("09:30"), t("12:00")))).toBe("milestone_order");
    expect(code(() => milestoneUpdate(trip, "ARRIVED", t("08:30"), t("12:00")))).toBe("milestone_order");
    expect(code(() => milestoneUpdate(trip, "ARRIVED", t("13:00"), t("12:00")))).toBe("validation_error");
    expect(code(() => milestoneUpdate({ ...trip, status: "COMPLETED" }, "ARRIVED", t("11:00"), t("12:00")))).toBe("invalid_transition");
  });
  it("settles under the settings the trip was dispatched with", () => {
    const live = defaultFleetSettings();
    const snap = { ...live, marker: "dispatch-time" };
    expect(tripFleetSettings(snap, live)).toMatchObject({ marker: "dispatch-time" });
    expect(tripFleetSettings(null, live)).toBe(live);
  });
});
