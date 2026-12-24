import { describe, expect, it, vi } from "vitest";

let actor: { kind: "tenant"; tenantId: string; userId: string; isOwner: boolean; permissions: Set<string>; activeModules: string[]; organizationId: null } | null = null;
vi.mock("@/lib/api/csrf-guard", () => ({ requireCsrf: vi.fn(async () => undefined) }));
vi.mock("@/lib/auth/guards", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/guards")>()), requireTenantActor: vi.fn(async () => actor) }));

import { GET as get, POST as post } from "@/app/api/tenant/ledger/opening-balances/route";
import { runWithContext } from "@/lib/db/tenant-context";
import { postEvent } from "@/lib/ledger/events";
import { expensePaid } from "@/lib/ledger/posting-rules";
import { trialBalance } from "@/lib/ledger/post";
import { feeVarianceReport, signFeeVariance } from "@/lib/ledger/fee-variance";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

type Line = { code: string; side: "debit" | "credit"; amount: string; label: string; memo?: string };
const req = (method: string, body?: unknown, qs = "") => new Request(`http://books.opstrack.test/api/tenant/ledger/opening-balances${qs}`, { method, headers: { "content-type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) });

let tenantId = "";
const GET = (r: Request) => runWithContext({ mode: "tenant-admin", tenantId }, () => get(r));
const POST = (r: Request) => runWithContext({ mode: "tenant-admin", tenantId }, () => post(r));

describe("DM-009 ledger cut-over", () => {
  it("proposes from the records, posts once to the owner's figures, and starts the ledger at that date", async () => {
    const t = await makeTenant("Cutover Fuels");
    tenantId = t.id;
    const ids = await asPlatform(async () => {
      const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
      const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Zaria Rd" } });
      const owner = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("o")}@example.com`, passwordHash: "x", isOwner: true } as never });
      const clerk = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `${uniq("c")}@example.com`, passwordHash: "x", isOwner: false } as never });
      // 10,000 L at ₦850 + ₦500,000 transport → ₦900/L landed; 2,000 L left in the tank.
      const wb = await prisma.waybill.create({ data: { tenantId: t.id, number: uniq("WB-"), productType: "PMS", litersLoaded: 10000, truckPlate: "KAN-1", driverName: "Musa", recordedById: owner.id } });
      await prisma.waybillAllocation.create({ data: { tenantId: t.id, waybillId: wb.id, stationId: st.id, litersToDispense: 10000, litersReceived: 10000, costPerLiter: 850, transportationCost: 500000, deliveredAt: new Date("2026-11-20T10:00:00Z") } });
      await prisma.tank.create({ data: { tenantId: t.id, stationId: st.id, name: "PMS Tank 1", productType: "PMS", capacity: 33000, currentLiters: 2000 } });
      await prisma.client.create({ data: { tenantId: t.id, email: `${uniq("cl")}@example.com`, companyName: "Kaduna Haulage", billingModel: "POSTPAID", outstandingDebt: 50000, depositBalance: 10000 } });
      const tr = await prisma.transporter.create({ data: { tenantId: t.id, name: "Sahel Haulage" } });
      const trip = await prisma.transport.create({ data: { tenantId: t.id, transporterId: tr.id, destination: "Kano", ratePerLiter: 3, litersCarried: 33_000, status: "COMPLETED" } });
      await prisma.tripSettlement.create({ data: { tenantId: t.id, transportId: trip.id, transporterId: tr.id, status: "APPROVED", feeGross: 100000, deductionsTotal: 0, feeNet: 100000, lines: {}, settingsSnapshot: {}, computedAt: new Date("2026-11-25T10:00:00Z"), computedById: clerk.id, approvedAt: new Date("2026-11-26T10:00:00Z"), approvedById: owner.id } });
      const sup = await prisma.supplier.create({ data: { tenantId: t.id, name: "DEPOT ONE", depositBalance: 25000 } });
      // 1,000 L at ₦800 + ₦20 loading = ₦820,000, ₦700,000 paid → ₦120,000 owed.
      await prisma.order.create({ data: { tenantId: t.id, supplierId: sup.id, reference: uniq("PO-"), productType: "PMS", litersOrdered: 1000, pricePerLitre: 800, loadingCostPerLitre: 20, paymentPaid: 700000 } as never });
      await prisma.bankAccount.create({ data: { tenantId: t.id, scope: "STATION", accountName: "Cutover Fuels Ltd", accountNumber: "0123456789", bankName: "Example Bank" } });
      return { owner, clerk };
    });
    const as = (u: { id: string }, isOwner: boolean) => { actor = { kind: "tenant", tenantId: t.id, userId: u.id, isOwner, permissions: new Set(), activeModules: ["STATION", "FLEET"], organizationId: null }; };

    as(ids.clerk, false);
    expect((await GET(req("GET", undefined, "?asOf=2026-11-30"))).status).toBe(403);

    as(ids.owner, true);
    const proposal = (await (await GET(req("GET", undefined, "?asOf=2026-11-30"))).json()) as { data: { cutoverDate: string | null; lines: Line[] } };
    expect(proposal.data.cutoverDate).toBeNull();
    const by = (code: string) => proposal.data.lines.filter((l) => l.code === code).map((l) => l.amount);
    expect({ bank: by("1100"), owes: by("1200"), wallet: by("2100"), transporter: by("2010"), stock: by("1300"), supplier: by("2000"), deposit: by("1400") }).toEqual({ bank: ["0.00"], owes: ["50000.00"], wallet: ["10000.00"], transporter: ["100000.00"], stock: ["1800000.00"], supplier: ["120000.00"], deposit: ["25000.00"] });
    // The 1,000 L order has not been lifted: at the depot at order cost (₦820/L); nothing is on the road.
    expect({ depot: by("1320"), transit: by("1310") }).toEqual({ depot: ["820000.00"], transit: [] });

    // The owner fills in the bank statement balance and posts.
    const lines = proposal.data.lines.map((p: Line & { source?: string }) => {
      const l: Record<string, unknown> = { ...p };
      delete l.label;
      delete l.source;
      return p.code === "1100" ? { ...l, amount: "200000.00" } : l;
    });
    // The trip's fee recomputes to 33,000 L × ₦3 = ₦99,000 against ₦100,000 approved: sign-off comes first.
    expect(((await (await POST(req("POST", { asOf: "2026-11-30", lines }))).json()) as { error: { code: string } }).error.code).toBe("cutover_variance_unsigned");
    await asPlatform(async () => {
      const report = await feeVarianceReport(t.id, "2026-11-30" as never);
      expect(report.rows.map((r) => [r.net, r.recorded, r.variance])).toEqual([[99000, 100000, -1000]]);
      await signFeeVariance({ tenantId: t.id, asOf: "2026-11-30" as never, userId: ids.owner.id, fingerprint: report.fingerprint });
    });
    const posted = await POST(req("POST", { asOf: "2026-11-30", lines }));
    expect(posted.status).toBe(201);
    const tb = await asPlatform(() => trialBalance(t.id));
    expect(Object.fromEntries(tb.rows.map((r) => [r.code, Number(r.balance)]))).toMatchObject({ "1100": 200000, "1200": 50000, "2100": 10000, "2010": 100000, "1300": 1800000, "2000": 120000, "1400": 25000, "1320": 820000, "3900": 2665000 });
    expect(tb.debit).toBe(tb.credit);

    // Once only; and the ledger now starts at the cut-over.
    expect(((await (await POST(req("POST", { asOf: "2026-11-30", lines }))).json()) as { error: { code: string } }).error.code).toBe("ledger_cutover_done");
    await asPlatform(async () => {
      expect(await postEvent(expensePaid({ amount: "500", paidFrom: "cash" }), { tenantId: t.id, businessDate: "2026-11-29", idempotencyKey: uniq("k-") })).toBeNull();
      expect(await postEvent(expensePaid({ amount: "500", paidFrom: "cash" }), { tenantId: t.id, businessDate: "2026-12-01", idempotencyKey: uniq("k-") })).not.toBeNull();
    });
  });
});
