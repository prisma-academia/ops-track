import { describe, expect, it } from "vitest";
import { HANDOFF_TTL_MS, mintHandoff, redeemHandoff } from "@/lib/auth/handoff";
import { hashSessionToken } from "@/lib/auth/session-token";
import { asPlatform, makeTenant, prisma } from "./helpers";

const UA = "Mozilla/5.0 test-browser";

describe("DOM-005 cross-host hand-off codes", () => {
  it("redeems once, for the right tenant and browser only", async () => {
    const t = await makeTenant();
    const other = await makeTenant();
    const code = await asPlatform(() => mintHandoff(prisma, { tenantId: t.id, userId: "owner1", userType: "TENANT", userAgent: UA }));

    const stored = await asPlatform(() => prisma.handoffCode.findUnique({ where: { id: hashSessionToken(code) } }));
    expect(stored?.userId).toBe("owner1");
    expect(JSON.stringify(stored)).not.toContain(code);

    // Another tenant's host cannot use it (and does not burn it).
    expect(await asPlatform(() => redeemHandoff(prisma, code, { tenantId: other.id, userAgent: UA }))).toEqual({ ok: false, reason: "invalid" });

    expect(await asPlatform(() => redeemHandoff(prisma, code, { tenantId: t.id, userAgent: UA }))).toEqual({ ok: true, userId: "owner1", userType: "TENANT" });
    // Single use.
    expect(await asPlatform(() => redeemHandoff(prisma, code, { tenantId: t.id, userAgent: UA }))).toEqual({ ok: false, reason: "invalid" });
  });

  it("refuses another browser, an expired code and junk", async () => {
    const t = await makeTenant();
    const now = new Date("2026-12-22T12:00:00Z");
    const forwarded = await asPlatform(() => mintHandoff(prisma, { tenantId: t.id, userId: "u", userType: "TENANT", userAgent: UA }, now));
    expect(await asPlatform(() => redeemHandoff(prisma, forwarded, { tenantId: t.id, userAgent: "curl/8" }, now))).toEqual({ ok: false, reason: "other_browser" });

    const late = await asPlatform(() => mintHandoff(prisma, { tenantId: t.id, userId: "u", userType: "TENANT", userAgent: UA }, now));
    const after = new Date(now.getTime() + HANDOFF_TTL_MS + 1);
    expect(await asPlatform(() => redeemHandoff(prisma, late, { tenantId: t.id, userAgent: UA }, after))).toEqual({ ok: false, reason: "invalid" });

    expect(await asPlatform(() => redeemHandoff(prisma, "not-a-code", { tenantId: t.id, userAgent: UA }, now))).toEqual({ ok: false, reason: "invalid" });
    expect(await asPlatform(() => redeemHandoff(prisma, hashSessionToken(late), { tenantId: t.id, userAgent: UA }, now))).toEqual({ ok: false, reason: "invalid" });
  });
});
