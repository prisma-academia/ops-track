import { describe, expect, it } from "vitest";
import { DEFAULT_CHART, chartEntry } from "@/lib/ledger/chart";
import { normaliseJournal } from "@/lib/ledger/journal-rules";
import * as R from "@/lib/ledger/posting-rules";
import { sumMoney, toDecimal } from "@/lib/shared/money";

/** Deterministic pseudo-random amounts (no flaky seeds): 0 … 9,999,999.99 with kobo. */
function* amounts(seed: number) {
  let x = seed;
  for (;;) {
    x = (x * 1103515245 + 12345) % 2147483648;
    yield (x % 999_999_999) / 100;
  }
}

function assertBalanced(o: R.RuleOutput) {
  const d = sumMoney(o.lines.map((l) => l.debit ?? 0));
  const c = sumMoney(o.lines.map((l) => l.credit ?? 0));
  expect(d.equals(c)).toBe(true);
  for (const l of o.lines) {
    expect(chartEntry(l.code), `unknown account ${l.code}`).toBeDefined();
    const dv = toDecimal(l.debit ?? 0);
    const cv = toDecimal(l.credit ?? 0);
    expect(dv.isNegative() || cv.isNegative()).toBe(false);
    expect(dv.isZero() !== cv.isZero()).toBe(true);
  }
  // Whatever a rule produces is also a valid journal.
  if (o.lines.length) normaliseJournal({ businessDate: "2026-12-20", sourceType: o.sourceType, description: o.description, idempotencyKey: "k", lines: o.lines.map((l) => ({ ...l, accountId: l.code })) });
}

const balanceOf = (o: R.RuleOutput, code: string) => sumMoney(o.lines.filter((l) => l.code === code).map((l) => toDecimal(l.debit ?? 0).minus(toDecimal(l.credit ?? 0))));

describe("DM-003 chart of accounts", () => {
  it("has unique codes covering every type", () => {
    expect(new Set(DEFAULT_CHART.map((a) => a.code)).size).toBe(DEFAULT_CHART.length);
    expect(new Set(DEFAULT_CHART.map((a) => a.type))).toEqual(new Set(["ASSET", "LIABILITY", "EQUITY", "REVENUE", "EXPENSE"]));
  });
});

describe("DM-003 posting rules (INV: every rule balances for any input)", () => {
  it("station day: tenders vs sales, shortage, overage, COGS", () => {
    const g = amounts(7);
    for (let i = 0; i < 300; i++) {
      const n = () => g.next().value as number;
      const o = R.stationDaySales({
        stationId: "st",
        products: [{ productCode: "PMS", litres: n(), revenue: n(), cost: n() }, { productCode: "AGO", litres: n(), revenue: i % 3 ? n() : 0, cost: n() }],
        tenders: { cash: n(), pos: i % 2 ? n() : 0, transfer: n(), clientAccount: i % 5 ? 0 : n(), creditSale: 0, prepaid: i % 7 ? 0 : n(), voucher: 0 },
      });
      assertBalanced(o);
    }
    const short = R.stationDaySales({ stationId: "st", products: [{ productCode: "PMS", litres: 100, revenue: "89750", cost: "80000" }], tenders: { cash: "50000", pos: "39000" } });
    expect(balanceOf(short, "1210").toFixed(2)).toBe("750.00");
    expect(balanceOf(short, "4000").toFixed(2)).toBe("-89750.00");
    expect(balanceOf(short, "5000").toFixed(2)).toBe("80000.00");
    expect(balanceOf(short, "1300").toFixed(2)).toBe("-80000.00");
    const over = R.stationDaySales({ stationId: "st", products: [{ productCode: "PMS", litres: 1, revenue: 100, cost: 0 }], tenders: { cash: "100.50" } });
    expect(balanceOf(over, "4910").toFixed(2)).toBe("-0.50");
    expect(over.lines.some((l) => l.code === "5000")).toBe(false);
    expect(() => R.stationDaySales({ stationId: "st", products: [], tenders: { cash: -1 } })).toThrow(expect.objectContaining({ code: "validation_error" }));
  });

  it("trip settlement: net payable, or receivable when deductions exceed the fee", () => {
    const g = amounts(11);
    for (let i = 0; i < 300; i++) {
      const n = () => g.next().value as number;
      const o = R.tripSettled({ tripId: "t", transporterId: "tr", gross: n() / 10, deductions: [{ cause: "shortage", amount: n() / 20 }, { cause: "maintenance", amount: i % 2 ? n() / 30 : 0 }] });
      assertBalanced(o);
    }
    const pay = R.tripSettled({ tripId: "t", transporterId: "tr", gross: 500000, deductions: [{ cause: "shortage", amount: 120000 }, { cause: "maintenance", amount: 30000 }] });
    expect(balanceOf(pay, "2010").toFixed(2)).toBe("-350000.00");
    expect(balanceOf(pay, "5100").toFixed(2)).toBe("470000.00");
    expect(balanceOf(pay, "5200").toFixed(2)).toBe("-120000.00");
    const owe = R.tripSettled({ tripId: "t", transporterId: "tr", gross: 100000, deductions: [{ cause: "shortage", amount: 150000 }] });
    expect(balanceOf(owe, "1220").toFixed(2)).toBe("50000.00");
    expect(owe.lines.some((l) => l.code === "2010")).toBe(false);
  });

  it("every other rule balances and hits the planned accounts", () => {
    const g = amounts(3);
    for (let i = 0; i < 200; i++) {
      const v = g.next().value as number;
      const cases: [R.RuleOutput, string, string][] = [
        [R.tankVariance({ stationId: "s", productCode: "PMS", litres: 10, value: v, direction: "loss" }), "5200", "1300"],
        [R.tankVariance({ stationId: "s", productCode: "PMS", litres: 10, value: v, direction: "gain" }), "1300", "4900"],
        [R.lodgementMade({ stationId: "s", amount: v }), "1010", "1000"],
        [R.lodgementCleared({ stationId: "s", amount: v }), "1100", "1010"],
        [R.expensePaid({ amount: v, paidFrom: "cash" }), "6000", "1000"],
        [R.expensePaid({ amount: v, paidFrom: "bank", personal: true }), "3100", "1100"],
        [R.supplierPrepayment({ amount: v, supplierId: "sup" }), "1400", "1100"],
        [R.productLifted({ landedCost: v, litres: 33000, supplierId: "sup", tripId: "t", productCode: "PMS", prepaid: true }), "1310", "1400"],
        [R.productLifted({ landedCost: v, litres: 33000, supplierId: "sup", tripId: "t", productCode: "PMS", prepaid: false }), "1310", "2000"],
        [R.stationReceipt({ value: v, litres: 33000, stationId: "s", tripId: "t", productCode: "PMS" }), "1300", "1310"],
        [R.transitLoss({ value: v, litres: 50, tripId: "t", productCode: "PMS", chargedTo: "transporter", transporterId: "tr" }), "1220", "1310"],
        [R.transitLoss({ value: v, litres: 50, tripId: "t", productCode: "PMS", chargedTo: "company" }), "5200", "1310"],
        [R.transporterPaid({ amount: v, transporterId: "tr" }), "2010", "1100"],
        [R.prepaidTopUp({ amount: v, clientId: "c" }), "1100", "2100"],
        [R.invoicePayment({ amount: v, clientId: "c" }), "1100", "1200"],
      ];
      for (const [o, debit, credit] of cases) {
        assertBalanced(o);
        if (v > 0) {
          expect(o.lines.find((l) => l.debit)?.code).toBe(debit);
          expect(o.lines.find((l) => l.credit)?.code).toBe(credit);
        } else {
          expect(o.lines).toEqual([]);
        }
      }
    }
  });
});
