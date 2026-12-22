import { describe, expect, it } from "vitest";
import { PERMISSIONS, type TenantActor } from "@/lib/auth/permissions";
import { decidePriceChange, proposePrices, setPriceInline } from "@/lib/pricing/price-service";
import { findPriceAt } from "@/lib/pricing/current-price";
import { runWithContext } from "@/lib/db/tenant-context";
import { makeTenant, prisma, uniq } from "./helpers";

const H = 3_600_000;

describe("PRC-001 price changes", () => {
  it("applies small changes by price admins at once, holds big jumps for a second person, refuses back-dating", async () => {
    const t = await makeTenant("Price Fuels");
    await runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const station = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("ST-"), name: "Kano Road" } });
      const mk = (perms: string[], isOwner = false) => prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("u")}@example.com`, passwordHash: "x", isOwner, stationPermissions: perms } as never });
      const W = PERMISSIONS.TENANT_PRICES_WRITE.key;
      const [aU, bU, staffU, ownerU] = await Promise.all([mk([W]), mk([W]), mk([PERMISSIONS.TENANT_STATIONS_WRITE.key]), mk([], true)]);
      const as = (u: { id: string; isOwner: boolean; stationPermissions: string[] }): TenantActor => ({ kind: "tenant", userId: u.id, tenantId: t.id, isOwner: u.isOwner, organizationId: null, activeModules: ["STATION"], permissions: new Set(u.stationPermissions) });
      const [adminA, adminB, staff, owner] = [as(aU), as(bU), as(staffU), as(ownerU)];
      const now = new Date("2026-12-20T09:00:00Z");
      const price = (at = now) => findPriceAt(prisma, { tenantId: t.id, stationId: station.id, productType: "PMS", at }).then((p) => p?.pricePerLiter ?? null);
      const item = (pricePerLiter: number) => ({ stationId: station.id, productType: "PMS" as const, pricePerLiter });

      // First price: no previous, applies at once.
      const [first] = await proposePrices(adminA, { items: [item(900)], effectiveFrom: new Date(now.getTime() - H), now });
      expect(first.status).toBe("APPROVED");
      expect(await price()).toBe(900);

      // +5% within the default 10%: at once.
      const [small] = await proposePrices(adminA, { items: [item(945)], now });
      expect(small).toMatchObject({ status: "APPROVED" });
      expect(Number(small.deviationPct)).toBe(5);

      // +20%: waits; price unchanged.
      const [big] = await proposePrices(adminA, { items: [item(1134)], now, reason: "NNPC depot price up" });
      expect(big.status).toBe("PROPOSED");
      expect(await price()).toBe(945);
      await expect(decidePriceChange(adminA, big.id, "approve", null, prisma, now)).rejects.toMatchObject({ code: "sod_self_review" });
      await expect(decidePriceChange(staff, big.id, "approve", null, prisma, now)).rejects.toMatchObject({ code: "forbidden" });
      await expect(decidePriceChange(adminB, big.id, "reject", "", prisma, now)).rejects.toMatchObject({ code: "reason_required" });
      // Approved two hours later: takes effect at approval, not back-dated.
      const later = new Date(now.getTime() + 2 * H);
      const approved = await decidePriceChange(adminB, big.id, "approve", null, prisma, later);
      expect(approved.effectiveFrom.toISOString()).toBe(later.toISOString());
      expect(await price(new Date(later.getTime() - 1))).toBe(945);
      expect(await price(later)).toBe(1134);
      await expect(decidePriceChange(adminB, big.id, "reject", "late", prisma, later)).rejects.toMatchObject({ code: "invalid_transition" });

      // Staff without price rights can only propose; they may withdraw their own.
      const [fromStaff] = await proposePrices(staff, { items: [item(1130)], now: later });
      expect(fromStaff.status).toBe("PROPOSED");
      expect((await decidePriceChange(staff, fromStaff.id, "cancel", null, prisma, later)).status).toBe("CANCELLED");

      // Back-dating beyond the 2-hour window: refused unless owner.
      await expect(proposePrices(adminA, { items: [item(1140)], effectiveFrom: new Date(later.getTime() - 5 * H), now: later })).rejects.toMatchObject({ code: "backdate_not_allowed" });
      const [ownerOld] = await proposePrices(owner, { items: [item(2000)], effectiveFrom: new Date(later.getTime() - 5 * H), now: later });
      expect(ownerOld.status).toBe("APPROVED"); // owner: any size, any date

      // Scheduled: approved now, takes effect tomorrow.
      const tomorrow = new Date(later.getTime() + 24 * H);
      await proposePrices(owner, { items: [item(1150)], effectiveFrom: tomorrow, now: later });
      expect(await price(later)).toBe(1134);
      expect(await price(tomorrow)).toBe(1150);

      // Inline (session open / dip) with a big jump: proposal kept, request refused.
      await expect(setPriceInline(adminA, item(1600), "SESSION_OPEN", prisma)).rejects.toMatchObject({ code: "price_needs_approval" });
      expect(await prisma.priceChange.count({ where: { tenantId: t.id, source: "SESSION_OPEN", status: "PROPOSED" } })).toBe(1);

      // Every PriceControl row comes from an approved change.
      const controls = await prisma.priceControl.findMany({ where: { tenantId: t.id }, include: { priceChange: true } });
      expect(controls.every((c) => c.priceChange?.status === "APPROVED")).toBe(true);
    });
  });
});
