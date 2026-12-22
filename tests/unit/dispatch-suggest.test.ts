import { describe, expect, it } from "vitest";
import { suggestTrucks, type TruckOption } from "@/lib/fleet/dispatch";

const truck = (id: string, capacity: number, extra: Partial<TruckOption> = {}): TruckOption => ({ id, name: id, transporter: null, capacity, busy: false, blockers: [], ...extra });

describe("FLT-003 truck suggestions", () => {
  it("prefers a free truck with valid documents whose size fits the litres left", () => {
    const trucks = [
      truck("big-busy", 45_000, { busy: true }),
      truck("expired", 33_000, { blockers: [{ subject: "truck", id: "expired", name: "expired", type: "TRUCK_INSURANCE", expiresAt: new Date() }] }),
      truck("t33", 33_000),
      truck("t45", 45_000),
      truck("t15", 15_000),
    ];
    const s = suggestTrucks(33_000, trucks);
    expect(s.map((x) => x.truckId)).toEqual(["t33", "t45", "t15"]);
    expect(s[0].reasons[0]).toBe("Lifts all 33,000 L");
    // Small remainder: the smallest truck that is fullest wins.
    expect(suggestTrucks(14_000, trucks)[0].truckId).toBe("t15");
  });
});
