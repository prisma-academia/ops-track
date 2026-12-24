import { describe, expect, it } from "vitest";
import { gateDecision } from "@/lib/tenant/gate";

const t = (status: string, settings: Record<string, unknown> = {}) => ({ status, settingsJson: settings });

describe("TEN-001 tenant gate", () => {
  it("lets an active workspace through on both surfaces", () => {
    expect(gateDecision(t("ACTIVE"), "admin")).toBeNull();
    expect(gateDecision(t("ACTIVE"), "client")).toBeNull();
  });
  it("blocks suspended and archived workspaces everywhere", () => {
    expect(gateDecision(t("SUSPENDED"), "admin")).toMatchObject({ status: 403, code: "tenant_blocked", message: expect.stringContaining("suspended") });
    expect(gateDecision(t("ARCHIVED"), "client")).toMatchObject({ code: "tenant_blocked", message: expect.stringContaining("closed") });
  });
  it("maintenance returns 503 with the platform's message", () => {
    expect(gateDecision(t("ACTIVE", { maintenanceMode: true, maintenanceMessage: "Back at 6pm." }), "admin")).toMatchObject({ status: 503, code: "maintenance_mode", message: "Back at 6pm." });
  });
  it("the portal switch only affects the customer portal", () => {
    const off = t("ACTIVE", { allowClientPortal: false });
    expect(gateDecision(off, "admin")).toBeNull();
    expect(gateDecision(off, "client")).toMatchObject({ status: 403, code: "portal_disabled" });
  });
  it("broken settings fall back to defaults instead of locking anyone out", () => {
    expect(gateDecision(t("ACTIVE", "nonsense" as never), "client")).toBeNull();
  });
});
