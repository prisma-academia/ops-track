import { describe, expect, it } from "vitest";
import { assertManualOrderChange, deriveOrderStatus, type OrderFacts } from "@/lib/fleet/order-status";

const o = (f: Partial<OrderFacts>): OrderFacts => ({ status: "CONFIRMED", litersOrdered: 66_000, trips: [], paymentStatus: "UNPAID", toleranceLitres: 198, ...f });
const trip = (status: "IN_TRANSIT" | "COMPLETED" | "LOSS" | "CANCELLED", litersCarried = 33_000) => ({ status, litersCarried });

describe("FLT-001 derived order status", () => {
  it("follows the trips: confirmed → lifting → in transit → delivered → settled", () => {
    expect(deriveOrderStatus(o({}))).toBe("CONFIRMED");
    expect(deriveOrderStatus(o({ trips: [trip("IN_TRANSIT")] }))).toBe("ASSIGNED");
    expect(deriveOrderStatus(o({ trips: [trip("COMPLETED")] }))).toBe("ASSIGNED"); // half lifted, more trips to come
    expect(deriveOrderStatus(o({ trips: [trip("COMPLETED"), trip("IN_TRANSIT")] }))).toBe("IN_TRANSIT");
    expect(deriveOrderStatus(o({ trips: [trip("COMPLETED"), trip("LOSS", 32_850)] }))).toBe("DELIVERED"); // within 198 L tolerance
    expect(deriveOrderStatus(o({ trips: [trip("COMPLETED"), trip("COMPLETED")], paymentStatus: "CLEARED" }))).toBe("COMPLETED");
  });
  it("ignores cancelled trips, keeps unconfirmed and decided orders as they are", () => {
    expect(deriveOrderStatus(o({ trips: [trip("CANCELLED")] }))).toBe("CONFIRMED");
    expect(deriveOrderStatus(o({ status: "PENDING" }))).toBe("PENDING");
    expect(deriveOrderStatus(o({ status: "CANCELLED", trips: [trip("COMPLETED")] }))).toBe("CANCELLED");
    // A stale manual "ASSIGNED" with no trips falls back to confirmed (it used to hide the order from dispatch).
    expect(deriveOrderStatus(o({ status: "ASSIGNED" }))).toBe("CONFIRMED");
  });
  it("only confirm, cancel and reject are set by hand, and terms lock once work starts", () => {
    const code = (fn: () => void) => { try { fn(); return "ok"; } catch (e) { return (e as { code: string }).code; } };
    expect(code(() => assertManualOrderChange({ status: "CONFIRMED", liveTrips: 0, paid: 0 }, { status: "COMPLETED", touchesTerms: false }))).toBe("status_derived");
    expect(code(() => assertManualOrderChange({ status: "PENDING", liveTrips: 0, paid: 0 }, { status: "CONFIRMED", touchesTerms: true }))).toBe("ok");
    expect(code(() => assertManualOrderChange({ status: "ASSIGNED", liveTrips: 1, paid: 0 }, { status: "CANCELLED", touchesTerms: false }))).toBe("order_has_trips");
    expect(code(() => assertManualOrderChange({ status: "CONFIRMED", liveTrips: 0, paid: 5_000 }, { touchesTerms: true }))).toBe("order_locked");
    expect(code(() => assertManualOrderChange({ status: "CONFIRMED", liveTrips: 0, paid: 0 }, { status: "REJECTED", touchesTerms: false }))).toBe("invalid_transition");
  });
});
