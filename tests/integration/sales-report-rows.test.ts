import { describe, expect, it } from "vitest";
import { loadSalesReportRows } from "@/lib/sales/report-rows";
import { resolveReportRange } from "@/lib/reports/date-range";
import { runWithContext } from "@/lib/db/tenant-context";
import { asPlatform, makeTenant, prisma, uniq } from "./helpers";

async function seed() {
  const t = await makeTenant();
  const ids = await asPlatform(async () => {
    const u = await prisma.tenantUser.create({ data: { tenantId: t.id, email: `m-${uniq("")}@x.ng`, passwordHash: "x", firstName: "Ada", activeModules: ["STATION"] } });
    const org = await prisma.organization.create({ data: { tenantId: t.id, name: "HQ", slug: uniq("o") } });
    const st = await prisma.station.create({ data: { tenantId: t.id, organizationId: org.id, code: uniq("S"), name: "Main Road" } });
    return { u: u.id, st: st.id };
  });
  const sale = (day: string, extra: Record<string, unknown> = {}) =>
    asPlatform(() =>
      prisma.salesLog.create({
        data: { tenantId: t.id, stationId: ids.st, recordedById: ids.u, productType: "PMS", litersSold: 100, pricePerLiter: 950, amountPos: 0, amountTransfer: 0, logDate: new Date(`${day}T00:00:00Z`), status: "APPROVED", ...extra },
      }),
    );
  return { t, sale };
}

describe("PERF-001 (H-1) sales reports are date-bounded", () => {
  it("loads only the range, plus later repayments of sales inside it", async () => {
    const { t, sale } = await seed();
    const before = await sale("2026-11-30");
    const inside = await sale("2026-12-05");
    const lastDay = await sale("2026-12-10");
    const after = await sale("2026-12-11");
    const laterRepay = await sale("2026-12-15", { isDebtRepayment: true, parentdeliveryId: inside.id });
    const strayRepay = await sale("2026-12-16", { isDebtRepayment: true, parentdeliveryId: after.id });

    const range = resolveReportRange({ from: "2026-12-01", to: "2026-12-10" }, "2026-12-22");
    const r = await runWithContext({ mode: "tenant-admin", tenantId: t.id }, () => loadSalesReportRows({ tenantId: t.id }, range, 100));
    const got = r.rows.map((x) => x.id);
    expect(got).toEqual([lastDay.id, inside.id, laterRepay.id]);
    expect(got).not.toContain(before.id);
    expect(got).not.toContain(strayRepay.id);
    expect(r.truncated).toBe(false);
  });

  it("caps rows and reports truncation", async () => {
    const { t, sale } = await seed();
    for (const d of ["2026-12-01", "2026-12-02", "2026-12-03"]) await sale(d);
    const range = resolveReportRange({ from: "2026-12-01", to: "2026-12-03" }, "2026-12-22");
    const r = await runWithContext({ mode: "tenant-admin", tenantId: t.id }, () => loadSalesReportRows({ tenantId: t.id }, range, 2));
    expect(r.rows).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect(r.rows[0].logDate.toISOString().slice(0, 10)).toBe("2026-12-03");
  });
});
