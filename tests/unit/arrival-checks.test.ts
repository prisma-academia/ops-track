import { describe, expect, it } from "vitest";
import { assessArrival, normaliseSeals } from "@/lib/receiving/arrival-checks";

const all = { truckNumberVerified: true, driverVerified: true, waybillVerified: true, sealIntact: true };

describe("INV-001 arrival checks (US-5.1)", () => {
  it("passes when every check is answered yes and a photo is attached", () => {
    expect(assessArrival({ ...all, photos: 1, photosRequired: true }).error).toBeNull();
  });
  it("needs every check answered, and a photo when storage is set up", () => {
    const r = assessArrival({ truckNumberVerified: true, driverVerified: true, waybillVerified: true, photos: 0, photosRequired: true });
    expect(r.error?.code).toBe("arrival_checks_incomplete");
    expect(r.missing).toEqual(["seals", "an arrival photo"]);
  });
  it("doesn't need a photo when there is nowhere private to keep it", () => {
    expect(assessArrival({ ...all, photos: 0, photosRequired: false }).error).toBeNull();
  });
  it("a failed check needs a note, then goes ahead", () => {
    const broken = { ...all, sealIntact: false };
    expect(assessArrival({ ...broken, photos: 1, photosRequired: true }).error?.code).toBe("arrival_notes_required");
    const ok = assessArrival({ ...broken, photos: 1, photosRequired: true, notes: "Seal 2 cut, driver says depot" });
    expect(ok.error).toBeNull();
    expect(ok.failed).toEqual(["seals"]);
  });
  it("normalises seal numbers", () => {
    expect(normaliseSeals([" ab-12 ", "AB-12", "", "c9"])).toEqual(["AB-12", "C9"]);
  });
});
