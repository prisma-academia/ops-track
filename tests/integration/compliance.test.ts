import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string> } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/guards")>()),
  requireTenantActor: vi.fn(async () => actor),
}));

import { POST as createTransports } from "@/app/api/tenant/fleet/transports/route";
import { assertDispatchable, dispatchBlockers, runComplianceAlerts } from "@/lib/fleet/compliance";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const TODAY = d("2026-12-22");

async function fleet() {
  const t = await makeTenant("Compliance Haulage");
  return runWithContext({ mode: "tenant-admin", tenantId: t.id }, async () => {
    const transporter = await prisma.transporter.create({ data: { tenantId: t.id, name: "Own fleet" } });
    const truck = await prisma.truck.create({ data: { tenantId: t.id, transporterId: transporter.id, name: uniq("KAN-"), capacityLiters: 33000 } });
    const driver = await prisma.driver.create({ data: { tenantId: t.id, transporterId: transporter.id, firstName: "Musa", lastName: "Bello" } });
    const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
    return { tenantId: t.id, transporter, truck, driver, owner };
  });
}

describe("FLT-007 compliance documents", () => {
  it("blocks dispatch on the latest expired blocking document only", async () => {
    const f = await fleet();
    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, async () => {
      const db = prisma;
      const ids = { truckIds: [f.truck.id], driverIds: [f.driver.id] };
      expect(await dispatchBlockers(db, f.tenantId, ids, TODAY)).toEqual([]);

      // An expired permit does not block; expired insurance does.
      await db.complianceDocument.create({ data: { tenantId: f.tenantId, truckId: f.truck.id, type: "TRUCK_PERMIT", expiresAt: d("2026-01-01") } });
      expect(await dispatchBlockers(db, f.tenantId, ids, TODAY)).toEqual([]);
      await db.complianceDocument.create({ data: { tenantId: f.tenantId, truckId: f.truck.id, type: "TRUCK_INSURANCE", expiresAt: d("2026-12-21") } });
      expect((await dispatchBlockers(db, f.tenantId, ids, TODAY)).map((b) => b.type)).toEqual(["TRUCK_INSURANCE"]);
      // Expiring today is still valid.
      expect(await dispatchBlockers(db, f.tenantId, ids, d("2026-12-21"))).toEqual([]);

      // Renewal: a newer insurance supersedes the expired one.
      await db.complianceDocument.create({ data: { tenantId: f.tenantId, truckId: f.truck.id, type: "TRUCK_INSURANCE", expiresAt: d("2027-12-21") } });
      expect(await dispatchBlockers(db, f.tenantId, ids, TODAY)).toEqual([]);

      // A licence expiry typed on the driver record counts until a licence document exists.
      await db.driver.update({ where: { id: f.driver.id }, data: { licenseExpiryDate: d("2026-06-30") } });
      await expect(assertDispatchable(db, f.tenantId, [{ truckId: f.truck.id, driverId: f.driver.id }], TODAY)).rejects.toMatchObject({
        status: 409,
        code: "document_expired",
      });
      await db.complianceDocument.create({ data: { tenantId: f.tenantId, driverId: f.driver.id, type: "DRIVER_LICENCE", expiresAt: d("2028-06-30") } });
      await assertDispatchable(db, f.tenantId, [{ truckId: f.truck.id, driverId: f.driver.id }], TODAY);
    });
  });

  it("the transports API refuses a truck with expired insurance", async () => {
    const f = await fleet();
    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, () =>
      prisma.complianceDocument.create({ data: { tenantId: f.tenantId, truckId: f.truck.id, type: "TRUCK_ROADWORTHINESS", expiresAt: d("2020-01-01") } }),
    );
    actor = { kind: "tenant", tenantId: f.tenantId, userId: f.owner.id, isOwner: true, permissions: new Set() };
    const res = await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, () =>
      createTransports(
        new Request("http://acme.opstrack.test/api/tenant/fleet/transports", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            assignments: [{ transporterId: f.transporter.id, truckId: f.truck.id, driverId: f.driver.id, destination: "Kano", ratePerLiter: 5, litersCarried: 33000 }],
          }),
        }),
      ),
    );
    const body = (await res.json()) as { error?: { code: string; message: string } };
    expect(res.status).toBe(409);
    expect(body.error?.code).toBe("document_expired");
    expect(body.error?.message).toContain("road-worthiness");
    expect(await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, () => prisma.transport.count({ where: { truckId: f.truck.id } }))).toBe(0);
  });

  it("alerts owners once per stage", async () => {
    const f = await fleet();
    await runWithContext({ mode: "tenant-admin", tenantId: f.tenantId }, () =>
      prisma.complianceDocument.create({ data: { tenantId: f.tenantId, truckId: f.truck.id, type: "TRUCK_INSURANCE", expiresAt: d("2027-01-05") } }),
    );
    const messages = () => asPlatform(() => prisma.notificationMessage.findMany({ where: { tenantId: f.tenantId }, orderBy: { createdAt: "asc" } }));

    await asPlatform(() => runComplianceAlerts(new Date("2026-12-22T08:00:00Z"))); // 14 days left
    await asPlatform(() => runComplianceAlerts(new Date("2026-12-23T08:00:00Z"))); // 13 days: same stage, no repeat
    let list = await messages();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("Documents expiring soon");
    expect(list[0].body).toContain("Insurance expires in 14 days");
    expect(list[0].audienceIds).toEqual([f.owner.id]);

    await asPlatform(() => runComplianceAlerts(new Date("2027-01-06T08:00:00Z"))); // expired
    list = await messages();
    expect(list).toHaveLength(2);
    expect(list[1].title).toBe("Expired documents are blocking dispatch");
    await asPlatform(() => runComplianceAlerts(new Date("2027-01-07T08:00:00Z")));
    expect(await messages()).toHaveLength(2);
  });
});
