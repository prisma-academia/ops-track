import { describe, expect, it } from "vitest";
import { assertDropVolume, classifyDelivery } from "@/lib/fleet/delivery-type";

describe("FLT-004 delivery types", () => {
  it("classifies from the recipient, not the form", () => {
    expect(classifyDelivery({ stationId: "s", transportId: "t", stationOrgType: "INTERNAL" })).toEqual({ deliveryType: "STATION_RECEIPT", isTransfer: true });
    expect(classifyDelivery({ stationId: "s", transportId: "t", stationOrgType: "EXTERNAL" })).toEqual({ deliveryType: "STATION_RECEIPT", isTransfer: false });
    expect(classifyDelivery({ customerId: "c", transportId: "t" })).toEqual({ deliveryType: "CUSTOMER_DROP", isTransfer: false });
    expect(classifyDelivery({ customerId: "c" })).toEqual({ deliveryType: "EX_DEPOT_PICKUP", isTransfer: false });
  });
  it("received + returned can't exceed despatched", () => {
    const code = (fn: () => void) => { try { fn(); return "ok"; } catch (e) { return (e as { code: string }).code; } };
    expect(code(() => assertDropVolume({ despatched: 33_000, received: 32_900, returned: 100 }))).toBe("ok");
    expect(code(() => assertDropVolume({ despatched: 33_000, received: null, returned: 0 }))).toBe("ok");
    expect(code(() => assertDropVolume({ despatched: 33_000, received: 33_000.5, returned: 0 }))).toBe("ok"); // rounding
    expect(code(() => assertDropVolume({ despatched: 33_000, received: 33_200, returned: 0 }))).toBe("invalid_volume");
    expect(code(() => assertDropVolume({ despatched: 33_000, received: 32_000, returned: 1_500 }))).toBe("invalid_volume");
  });
});
