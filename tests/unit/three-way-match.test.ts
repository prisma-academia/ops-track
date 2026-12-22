import { describe, expect, it } from "vitest";
import { threeWayMatch } from "@/lib/receiving/three-way-match";

const base = { ticketLitres: 33_000, allocatedLitres: 33_000, allocatedTotal: 33_000, tolerancePct: 0.3, supplierType: "DEPOT" as const };

describe("INV-001 three-way match (US-5.2)", () => {
  it("charges only the shortage beyond tolerance, to the transporter for a depot lifting", () => {
    const r = threeWayMatch({ ...base, receivedLitres: 32_780 });
    expect(r).toMatchObject({ status: "DISPUTED", shortage: 220, allowance: 99, chargeable: 121, attribution: "TRANSPORTER" });
  });
  it("charges a local supplier instead", () => {
    expect(threeWayMatch({ ...base, supplierType: "LOCAL", receivedLitres: 32_780 }).attribution).toBe("SUPPLIER");
  });
  it("leaves attribution open when the supplier type is unknown", () => {
    expect(threeWayMatch({ ...base, supplierType: null, receivedLitres: 32_780 }).attribution).toBe("UNASSIGNED");
  });
  it("reconciles a shortage within tolerance", () => {
    expect(threeWayMatch({ ...base, receivedLitres: 32_950 })).toMatchObject({ status: "RECONCILED", shortage: 50, chargeable: 0, attribution: "NONE" });
  });
  it("flags allocations that don't add up to the loading ticket, and big over-deliveries", () => {
    expect(threeWayMatch({ ...base, allocatedTotal: 30_000, receivedLitres: 33_000 }).reasons[0]).toMatch(/don't match the loading ticket/);
    expect(threeWayMatch({ ...base, receivedLitres: 33_500 })).toMatchObject({ status: "DISPUTED", chargeable: 0, attribution: "NONE" });
  });
});
