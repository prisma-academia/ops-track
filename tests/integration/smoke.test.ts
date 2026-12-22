import { describe, expect, it } from "vitest";
import { asPlatform, makeTenant, prisma } from "./helpers";

describe("QA-002 integration harness", () => {
  it("connects through Prisma and the tenant guard", async () => {
    const t = await makeTenant();
    const found = await asPlatform(() => prisma.tenant.findUnique({ where: { id: t.id } }));
    expect(found?.slug).toBe(t.slug);
  });
  it("fails closed without a context", async () => {
    await expect(prisma.billingInvoice.findMany()).rejects.toThrow();
  });
});

describe("runWithContext with lazy Prisma queries", () => {
  it("executes a non-awaited scoped query inside the bound context", async () => {
    const { runWithContext } = await import("@/lib/db/tenant-context");
    const rows = await runWithContext({ mode: "platform", tenantId: null }, () => prisma.billingInvoice.findMany({ take: 1 }));
    expect(Array.isArray(rows)).toBe(true);
  });
});

describe("BIL-012 read-only enforcement through Prisma", () => {
  it("blocks scoped writes under a read-only policy and allows billing writes", async () => {
    const { runWithContext } = await import("@/lib/db/tenant-context");
    const { BillingReadOnlyError } = await import("@/lib/billing/read-only-error");
    const t = await makeTenant();
    const ctx = { mode: "tenant-admin" as const, tenantId: t.id, writePolicy: { access: "read_only" as const } };
    await expect(
      runWithContext(ctx, () => prisma.station.create({ data: { tenantId: t.id, name: "Kano 1" } as never })),
    ).rejects.toBeInstanceOf(BillingReadOnlyError);
    const log = await runWithContext(ctx, () =>
      prisma.activityLog.create({ data: { tenantId: t.id, actorType: "SYSTEM", actorId: "test", action: "x", targetType: "Tenant", targetId: t.id } }),
    );
    expect(log.id).toBeTruthy();
  });
});
