import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  balanceSummary,
  buildPaymentLines,
  isLegacyLine,
  previewDipCorrection,
  saleFlow,
  saleMetrics,
  type PaymentEntry,
  type SalesReportRow,
} from "@/app/admin/(station)/station/sales-reports/[id]/sales-report-model";
import { SalesReportHeader } from "@/app/admin/(station)/station/sales-reports/[id]/sales-report-header";
import {
  latestPrices,
  ledgerView,
  managerNames,
  naira,
  stationGps,
  tankEquipment,
  tankTotals,
  waybillSummary,
} from "@/app/admin/(station)/station/stations/[id]/station-details-model";
import {
  AddTankSchema,
  capacityBelowStockError,
  editTankPayload,
  nozzleNames,
  tankHasRecords,
} from "@/app/admin/(station)/station/stations/[id]/tank-forms";
import {
  balanceAmount,
  depositError,
  driverPayload,
  orderTotals,
  prependUnique,
  vehiclePayload,
  weeklyActivity,
} from "@/app/c/dashboard/client-dashboard-model";

const user = { id: "u1", email: "clerk@example.com", firstName: "Ada", lastName: null };

function entry(over: Partial<PaymentEntry> = {}): PaymentEntry {
  return { id: "s1", amountPos: 0, amountTransfer: 0, status: "PENDING", logDate: "2026-12-01T00:00:00.000Z", ...over };
}

function report(over: Partial<SalesReportRow> = {}): SalesReportRow {
  return {
    ...entry(),
    tenantId: "t1",
    stationId: "st1",
    productType: "PMS",
    litersSold: 1000,
    pricePerLiter: 900,
    station: { id: "st1", name: "Kaduna Road", code: "KDR" },
    recordedBy: user,
    approvedBy: null,
    ...over,
  } as SalesReportRow;
}

describe("UX-008b sales report model", () => {
  it("splits a legacy sale into POS and transfer lines, numbering repeats", () => {
    const lines = buildPaymentLines(entry({ amountPos: 500, amountTransfer: 200, posBankAccount: { id: "b", bankName: "GTB", accountName: "Ops", accountNumber: "0123" } }), "INITIAL_SALE", "s1");
    expect(lines.map((l) => [l.id, l.label, l.amount, l.bankName])).toEqual([
      ["s1-pos", "POS", 500, "GTB"],
      ["s1-transfer", "Transfer", 200, "—"],
    ]);
    expect(lines.every(isLegacyLine)).toBe(true);
  });

  it("follows a repayment back to its parent sale and counts only approved money", () => {
    const parentSale = {
      ...entry({ id: "parent", payments: [
        { id: "p1", method: "POS" as const, amount: 300_000, status: "APPROVED" as const },
        { id: "p2", method: "POS" as const, amount: 100_000, status: "PENDING" as const },
      ] }),
      productType: "PMS",
      litersSold: 1000,
      pricePerLiter: 900,
      appliedCredit: 50_000,
      debtRepayments: [
        entry({ id: "r2", logDate: "2026-12-03T00:00:00.000Z", payments: [{ id: "p4", method: "TRANSFER", amount: 10_000, status: "APPROVED" }] }),
        entry({ id: "r1", logDate: "2026-12-02T00:00:00.000Z", payments: [{ id: "p3", method: "TRANSFER", amount: 20_000, status: "APPROVED" }] }),
      ],
    };
    const flow = saleFlow(report({ id: "r1", isDebtRepayment: true, parentSale }));
    expect(flow.children.map((c) => c.id)).toEqual(["r1", "r2"]);
    expect(flow.paymentLines.map((l) => l.label)).toEqual(["POS 1", "POS 2", "Transfer 1", "Transfer 2"]);
    expect(flow.paymentLines.find((l) => l.isCurrent)?.paymentId).toBe("p3");

    const m = saleMetrics(flow.parent, flow.children, flow.paymentLines);
    expect(m.expected).toBe(900_000);
    expect(m.received).toBe(300_000 + 30_000 + 50_000);
    expect(m.outstanding).toBe(520_000);
    expect(m.pendingApprovals).toBe(1);
    expect(balanceSummary(m)).toMatchObject({ tone: "debt", title: "Debt", receivedLabel: "Received amount" });
    expect(balanceSummary({ ...m, outstanding: 0, pendingApprovals: 0 })).toMatchObject({ tone: "settled", value: "Settled", receivedLabel: "Reconciled amount" });
    expect(balanceSummary({ ...m, outstanding: -1500 }).value).toBe("₦1,500.00");
  });

  it("previews a dip correction and rejects bad input", () => {
    const dip = { expectedOpening: 20_000 };
    expect(previewDipCorrection(dip, "12,500")).toEqual({ left: 12_500, newSold: 7_500 });
    expect(previewDipCorrection(dip, "25000")).toEqual({ left: 25_000, newSold: 0 });
    expect(previewDipCorrection(dip, "-1")).toBeNull();
    expect(previewDipCorrection(dip, "  ")).toBeNull();
    expect(previewDipCorrection(null, "10")).toBeNull();
  });

  it("renders the header and summary on the server", () => {
    const r = report({ status: "APPROVED", amountPos: 900_000 });
    const flow = saleFlow(r);
    const html = renderToStaticMarkup(
      createElement(SalesReportHeader, { report: r, metrics: saleMetrics(flow.parent, flow.children, flow.paymentLines), dippingAlert: null }),
    );
    expect(html).toContain("Kaduna Road (KDR)");
    expect(html).toContain("Approved");
    expect(html).toContain("1,000 L");
    expect(html).toContain("Settled");
  });
});

describe("UX-008b station details model", () => {
  it("summarises managers, prices, GPS and the ledger", () => {
    expect(managerNames([])).toBe("Unassigned");
    expect(managerNames([{ firstName: "Musa", lastName: "Bello", email: "m@example.com" }, { email: "x@example.com" }])).toBe("Musa Bello, x@example.com");
    expect(latestPrices([
      { productType: "PMS", pricePerLiter: 850, effectiveFrom: "2026-11-01" },
      { productType: "PMS", pricePerLiter: 900, effectiveFrom: "2026-12-01" },
    ])).toEqual({ PMS: 900 });
    expect(stationGps({})).toBeNull();
    expect(stationGps({ latitude: "10.5", altitude: 600 })).toBe("LAT 10.500000 · ALT 600.0m");
    expect(ledgerView({ expectedRevenue: 10, totalReceived: 8, balance: -2, overpayment: 0, underpayment: 2, totalSalesCount: 1 })).toMatchObject({ tone: "shortfall", gapTitle: "Shortfall", gapAmount: 2 });
    expect(ledgerView(null)).toMatchObject({ tone: "reconciled", gapAmount: 0 });
    expect(naira(1234.5)).toBe("₦1,234.50");
    expect(naira(1.2345, { min: 2, max: 3 })).toBe("₦1.235");
  });

  it("totals tank stock and equipment", () => {
    expect(tankTotals([
      { productType: "PMS", currentLiters: "1000", capacity: "5000" },
      { productType: "PMS", currentLiters: 500, capacity: 5000 },
      { productType: "AGO", currentLiters: null, capacity: 3000 },
    ])).toEqual({ byProduct: { PMS: 1500, AGO: 0 }, volume: 1500, capacity: 13000 });
    expect(tankEquipment("t1", [{ tankId: "t1", nozzles: [1, 2] }, { tankId: "t1" }, { tankId: "t2", nozzles: [1] }])).toEqual({ pumps: 2, nozzles: 2 });
    expect(waybillSummary({ waybill: { productType: "AGO" }, litersReceived: "33000" })).toEqual({ productType: "AGO", dispatchedAt: null, litres: 33000 });
  });

  it("keeps tank form rules", () => {
    expect(AddTankSchema.safeParse({ name: "TANK 1", productType: "PMS", capacity: "1000", currentLiters: "1500" }).success).toBe(false);
    expect(AddTankSchema.parse({ name: "TANK 1", productType: "PMS", capacity: "1000", currentLiters: "", waterLevel: "" })).toMatchObject({ capacity: 1000, currentLiters: null, waterLevel: null });
    expect(nozzleNames(3).map((n) => n.name)).toEqual(["Nozzle A", "Nozzle B", "Nozzle C"]);
    expect(tankHasRecords({ id: "t1", _count: { stockMovements: 1 } }, [])).toBe(false);
    expect(tankHasRecords({ id: "t1", _count: { stockMovements: 2 } }, [])).toBe(true);
    expect(tankHasRecords({ id: "t1" }, [{ tankId: "t1" }])).toBe(true);
    expect(capacityBelowStockError(900, "1000")).toBe("Tank capacity cannot be reduced below current stock (1,000 L).");
    expect(capacityBelowStockError(1000, "1000")).toBeNull();
    const values = { name: "T", productType: "AGO", capacity: 10, currentLiters: 5, waterLevel: null, temperature: 30 };
    expect(editTankPayload(values, true)).toEqual({ name: "T", waterLevel: null, temperature: 30, capacity: 10 });
    expect(editTankPayload(values, false)).toMatchObject({ productType: "AGO", currentLiters: 5 });
  });
});

describe("UX-008b client dashboard model", () => {
  const orders = [
    { liters: 40, totalAmount: 36_000, productType: "PMS", createdAt: "2026-12-21T10:00:00" },
    { liters: "60", totalAmount: "54000", productType: "AGO", createdAt: "2026-12-23T08:00:00" },
    { liters: 100, totalAmount: 90_000, productType: "AGO", createdAt: "2026-12-01T08:00:00" },
  ];

  it("totals volume and spend by product", () => {
    expect(orderTotals(orders)).toEqual({ volume: 200, spend: 180_000, pms: 40, ago: 160 });
    expect(orderTotals(null)).toEqual({ volume: 0, spend: 0, pms: 0, ago: 0 });
  });

  it("buckets the last 7 Lagos days, compares with the week before, and has no made-up bars", () => {
    const now = new Date("2026-12-23T12:00:00Z"); // Wednesday
    const week = weeklyActivity(
      [
        { liters: "40", totalAmount: "36000", at: "2026-12-21T08:00:00Z" },
        // 23:30 UTC on the 22nd is 00:30 on the 23rd in Lagos.
        { liters: 60, totalAmount: 54_000, at: "2026-12-22T23:30:00Z" },
        { liters: 50, totalAmount: 45_000, at: "2026-12-14T08:00:00Z" },
        { liters: 999, totalAmount: 1, at: "2026-12-01T08:00:00Z" },
      ],
      now,
      "Africa/Lagos",
    );
    expect(week.days.map((d) => d.date)).toEqual(["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"]);
    expect(week.days.map((d) => d.liters)).toEqual([0, 0, 0, 0, 40, 0, 60]);
    expect(week.days[6]).toMatchObject({ day: "We", isPeak: true, heightPercent: 100 });
    expect(week.thisWeek).toEqual({ fills: 2, liters: 100, spend: 90_000 });
    expect(week.lastWeek).toEqual({ fills: 1, liters: 50, spend: 45_000 });
    expect(week.fillsChange).toEqual({ kind: "pct", pct: 100 });
    const empty = weeklyActivity([], now, "Africa/Lagos");
    expect(empty.days.every((d) => d.heightPercent === 4 && !d.isPeak)).toBe(true);
    expect(empty.spendChange).toEqual({ kind: "none" });
  });

  it("builds payloads and validates the deposit", () => {
    expect(balanceAmount({ billingModel: "PREPAID", depositBalance: "5000", outstandingDebt: 1 })).toBe(5000);
    expect(balanceAmount({ billingModel: "POSTPAID", depositBalance: 5000, outstandingDebt: "120" })).toBe(120);
    expect(depositError("99")).toBe("Minimum deposit amount is ₦100.");
    expect(depositError("")).not.toBeNull();
    expect(depositError("100")).toBeNull();
    expect(vehiclePayload({ plateNumber: " abc-123xy ", makeModel: " ", fuelType: "AGO", tankCapacity: 70, dailyLimitLiters: "" })).toEqual({
      plateNumber: "ABC-123XY", makeModel: undefined, fuelType: "AGO", tankCapacity: 70, dailyLimitLiters: undefined,
    });
    expect(driverPayload({ fullName: " Ibrahim Musa ", phone: " 08012345678 ", licenseNumber: "" })).toEqual({ fullName: "Ibrahim Musa", phone: "08012345678", licenseNumber: undefined });
    expect(prependUnique([{ id: "a" }, { id: "b" }], { id: "b" }).map((r) => r.id)).toEqual(["b", "a"]);
  });
});
