import { describe, expect, it } from "vitest";
import { onboardingSteps } from "@/lib/tenant/onboarding";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

describe("SS-004 onboarding checklist", () => {
  it("ticks steps from the workspace's own data", async () => {
    const t = await makeTenant("Fresh Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const done = async () => (await onboardingSteps(t.id, "STATION")).filter((s) => s.done).map((s) => s.key);
      expect(await done()).toEqual([]);
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "First" } });
      await prisma.tank.create({ data: { tenantId: t.id, stationId: station.id, name: "PMS 1", productType: "PMS", capacity: 33000, currentLiters: 0 } as never });
      await prisma.bankAccount.create({ data: { tenantId: t.id, scope: "STATION", accountName: "Fresh", accountNumber: "0099887766", bankName: "Example Bank" } });
      expect(await done()).toEqual(["stations", "tanks", "bank"]);
      const fleet = await onboardingSteps(t.id, "FLEET");
      expect(fleet.map((s) => s.key)).toEqual(["trucks", "drivers", "transporters", "bank", "staff", "first-trip"]);
      expect(fleet.find((s) => s.key === "bank")!.done).toBe(false); // station account doesn't count for fleet
    });
  });
});
