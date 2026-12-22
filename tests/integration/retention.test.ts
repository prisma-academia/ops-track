import { describe, expect, it } from "vitest";
import { purgeExpired } from "@/lib/maintenance/retention";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

describe("DM-013 retention purge", () => {
  it("deletes only rows past their retention window", async () => {
    const t = await makeTenant();
    const now = new Date("2027-08-01T00:00:00Z");
    const d = (days: number) => new Date(now.getTime() - days * 86_400_000);
    await asPlatform(async () => {
      await prisma.session.createMany({
        data: [
          { id: uniq("s_old"), userId: "u1", userType: "TENANT", tenantId: t.id, expiresAt: d(31) },
          { id: uniq("s_rev"), userId: "u1", userType: "TENANT", tenantId: t.id, expiresAt: d(-10), revokedAt: d(40) },
          { id: uniq("s_live"), userId: "u1", userType: "TENANT", tenantId: t.id, expiresAt: d(-10) },
          { id: uniq("s_recent"), userId: "u1", userType: "TENANT", tenantId: t.id, expiresAt: d(5) },
        ],
      });
      await prisma.otpRequest.createMany({
        data: [
          { identifier: "a@x.ng", codeHash: "h", purpose: "TENANT_REGISTRATION", expiresAt: d(31) },
          { identifier: "a@x.ng", codeHash: "h", purpose: "TENANT_REGISTRATION", expiresAt: d(1) },
        ],
      });
      await prisma.loginAttempt.createMany({
        data: [
          { identifier: "a@x.ng", scope: "TENANT", success: false, createdAt: d(91) },
          { identifier: "a@x.ng", scope: "TENANT", success: false, createdAt: d(10) },
        ],
      });
    });
    const r = await asPlatform(() => purgeExpired(now));
    expect(r.sessions).toBe(2);
    expect(r.otpRequests).toBe(1);
    expect(r.loginAttempts).toBe(1);
    const left = await asPlatform(() => prisma.session.count({ where: { tenantId: t.id } }));
    expect(left).toBe(2);
  });
});
