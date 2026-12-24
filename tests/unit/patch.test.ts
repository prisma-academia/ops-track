import { describe, expect, it } from "vitest";
import { pickSent } from "@/lib/api/patch";
import { tenantSettingsSchema } from "@/lib/tenant/settings";

describe("pickSent (zod 4 partial defaults)", () => {
  it("keeps only keys the client sent, recursively", () => {
    const raw = { timezone: "Africa/Lagos", fleet: { a: 1 } };
    const parsed = { timezone: "Africa/Lagos", currency: "USD", fleet: { a: 1, b: 2 }, list: [1] };
    expect(pickSent(parsed, raw)).toEqual({ timezone: "Africa/Lagos", fleet: { a: 1 } });
  });
  it("a timezone-only settings patch no longer resets currency or variance settings", () => {
    const raw = { timezone: "Africa/Lagos" };
    const patch = pickSent(tenantSettingsSchema.partial().parse(raw), raw);
    expect(Object.keys(patch)).toEqual(["timezone"]);
  });
});
