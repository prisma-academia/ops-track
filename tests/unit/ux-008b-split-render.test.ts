import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The islands call useRouter; outside the app router it needs a stand-in.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));

import { ClientPortalDashboard, type PortalClient } from "@/app/c/dashboard/client-portal-dashboard";
import { StationDetailsManager, type StationDetail } from "@/app/admin/(station)/station/stations/[id]/station-details-manager";
import { SalesReportPayments } from "@/app/admin/(station)/station/sales-reports/[id]/sales-report-payments";
import { buildPaymentLines } from "@/app/admin/(station)/station/sales-reports/[id]/sales-report-model";

// UX-008b: the split pages still render end to end (server sections plus islands).
describe("UX-008b split pages render", () => {
  it("client portal dashboard", () => {
    const client: PortalClient = {
      companyName: "Example Haulage Ltd",
      email: "fleet@example.com",
      billingModel: "PREPAID",
      creditLimit: 0,
      depositBalance: 250000,
      outstandingDebt: 0,
      dailyMaxLiters: null,
      allowedStations: [{ station: { id: "st1", name: "Kano Road", code: "KNR", location: "Kano" } }],
      vehicles: [{ id: "v1", plateNumber: "ABC-123XY", fuelType: "AGO", tankCapacity: 70 }],
      drivers: [],
      fuelOrders: [{ id: "o1", createdAt: "2026-12-20T09:00:00.000Z", liters: 1200, productType: "AGO", pricePerLiter: 1100, totalAmount: 1320000, status: "COMPLETED" }],
      walletLedgers: [],
    };
    const html = renderToStaticMarkup(createElement(ClientPortalDashboard, { client, tenantName: "Example Energy" }));
    expect(html).toContain("Example Haulage Ltd");
    expect(html).toContain("₦250,000");
    expect(html).toContain("1 Vehicles");
    expect(html).toContain("0 Active");
    expect(html).toContain("Fleet Vehicles (1)");
    expect(html).toContain("₦1,320,000");
    expect(html).toContain("Corporate Account Details");
  });

  it("station details", () => {
    const station: StationDetail = {
      id: "st1",
      name: "Kaduna Road",
      code: "KDR",
      staff: [{ firstName: "Musa", lastName: "Bello", email: "musa@example.com" }],
      priceControls: [{ productType: "PMS", pricePerLiter: "900", effectiveFrom: "2026-12-01T00:00:00.000Z" }],
      tanks: [{ id: "t1", name: "TANK 1", productType: "PMS", capacity: "33000", currentLiters: "12000" }],
      pumps: [{ id: "p1", tankId: "t1", nozzles: [{}, {}] }],
    };
    const html = renderToStaticMarkup(createElement(StationDetailsManager, { station, initialLedger: { expectedRevenue: 1000, totalReceived: 900, balance: -100, overpayment: 0, underpayment: 100, totalSalesCount: 1 } }));
    expect(html).toContain("Musa Bello");
    expect(html).toContain("₦900.00 / L");
    expect(html).toContain("₦100.00");
    expect(html).toContain("Tank Overview");
    expect(html).toContain("Add Pump");
    expect(html).toContain("Recent Waybills");
  });

  it("sales report payments table", () => {
    const lines = buildPaymentLines({ id: "s1", amountPos: 5000, amountTransfer: 0, status: "PENDING", logDate: "2026-12-01T00:00:00.000Z" }, "INITIAL_SALE", "s1");
    const html = renderToStaticMarkup(createElement(SalesReportPayments, { stationId: "st1", reportId: "s1", paymentLines: lines }));
    expect(html).toContain("Amounts sent");
    expect(html).toContain("₦5,000.00");
  });
});
