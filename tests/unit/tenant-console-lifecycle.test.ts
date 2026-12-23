import { describe, expect, it } from "vitest";
import { tenantMachine, statusData } from "@/lib/tenant/lifecycle";
import { consoleActionsFor, CONSOLE_ACTION_INFO } from "@/lib/platform/tenant-actions";
import { decisionError } from "@/lib/platform/four-eyes";
import { tenantHealth } from "@/lib/platform/tenant-360";
import { gateDecision } from "@/lib/tenant/gate";
import { writePolicyFor } from "@/lib/billing/access";
import { assertWriteAllowed } from "@/lib/db/extension";

const NOW = new Date("2026-12-24T09:00:00Z");
const actor = (id: string, perms: string[] = ["platform.tenants:write"], isSuperAdmin = false) => ({ kind: "platform" as const, userId: id, isSuperAdmin, permissions: new Set(perms) });
const pending = { kind: "tenant.schedule_deletion", status: "PENDING" as const, requestedById: "staff-a", expiresAt: new Date(NOW.getTime() + 3_600_000) };

describe("CON-003 tenant lifecycle in the console", () => {
  it("extends the L1 machine with scheduled deletion", () => {
    expect(tenantMachine.contract()).toEqual([
      { action: "suspend", from: ["ACTIVE"], to: "SUSPENDED" },
      { action: "archive", from: ["ACTIVE", "SUSPENDED"], to: "ARCHIVED" },
      { action: "restore", from: ["SUSPENDED", "ARCHIVED"], to: "ACTIVE" },
      { action: "schedule_deletion", from: ["SUSPENDED", "ARCHIVED"], to: "PENDING_DELETION" },
      { action: "cancel_deletion", from: ["PENDING_DELETION"], to: "ARCHIVED" },
    ]);
    expect(statusData("PENDING_DELETION", "Owner asked", NOW, 30).deletionDueAt).toEqual(new Date("2027-01-23T09:00:00Z"));
    expect(statusData("ACTIVE", null, NOW).deletionDueAt).toBeNull();
  });

  it("offers only the actions allowed in each state", () => {
    expect(consoleActionsFor("ACTIVE", false)).toEqual(["suspend", "archive", "set_read_only"]);
    expect(consoleActionsFor("ACTIVE", true)).toEqual(["suspend", "archive", "clear_read_only"]);
    expect(consoleActionsFor("SUSPENDED", false)).toEqual(["restore", "archive", "schedule_deletion"]);
    expect(consoleActionsFor("PENDING_DELETION", false)).toEqual(["cancel_deletion"]);
    expect(CONSOLE_ACTION_INFO.schedule_deletion).toMatchObject({ fourEyes: true, destructive: true });
  });

  it("four-eyes: the requester can't approve or reject, only withdraw", () => {
    expect(decisionError(pending, "approve", actor("staff-a"), NOW)?.code).toBe("four_eyes_same_actor");
    expect(decisionError(pending, "reject", actor("staff-a"), NOW)?.code).toBe("four_eyes_same_actor");
    expect(decisionError(pending, "cancel", actor("staff-a"), NOW)).toBeNull();
    expect(decisionError(pending, "approve", actor("staff-b"), NOW)).toBeNull();
    expect(decisionError(pending, "approve", actor("staff-b", ["platform.tenants:read"]), NOW)?.code).toBe("forbidden");
    expect(decisionError(pending, "cancel", actor("staff-b"), NOW)?.code).toBe("forbidden");
    expect(decisionError(pending, "cancel", actor("owner", [], true), NOW)).toBeNull();
    expect(decisionError({ ...pending, status: "EXECUTED" }, "approve", actor("staff-b"), NOW)?.code).toBe("approval_closed");
    expect(decisionError({ ...pending, expiresAt: NOW }, "approve", actor("staff-b"), NOW)?.code).toBe("approval_expired");
  });

  it("blocks a workspace pending deletion and enforces the console read-only switch", () => {
    expect(gateDecision({ status: "PENDING_DELETION", settingsJson: {} }, "admin")?.code).toBe("tenant_blocked");
    const policy = writePolicyFor(null, true);
    expect(policy?.access).toBe("read_only");
    expect(() => assertWriteAllowed(policy, "Station", "create")).toThrow(/read-only by OpsTrack support/);
    expect(() => assertWriteAllowed(policy, "Station", "findMany")).not.toThrow();
    expect(writePolicyFor(null, false)).toBeUndefined();
  });

  it("scores health with named signals", () => {
    const base = { status: "ACTIVE" as const, readOnly: false, subscriptionStatus: "ACTIVE", lastLoginAt: new Date(NOW.getTime() - 86_400_000), failedActions7d: 0, overdueInvoices: 0, openCriticalFindings: 0, peakUsageRatio: 0.5 };
    expect(tenantHealth(base, NOW)).toEqual({ score: 100, grade: "good", signals: [] });
    const bad = tenantHealth({ ...base, subscriptionStatus: "PAST_DUE", overdueInvoices: 2, lastLoginAt: new Date(NOW.getTime() - 20 * 86_400_000) }, NOW);
    expect(bad.score).toBe(40);
    expect(bad.grade).toBe("at_risk");
    expect(bad.signals).toContain("No sign-in for 20 days");
    expect(tenantHealth({ ...base, status: "SUSPENDED" }, NOW).grade).toBe("at_risk");
    expect(tenantHealth({ ...base, readOnly: true }, NOW).grade).toBe("good");
  });
});
