import { describe, expect, it } from "vitest";
import { Linter } from "eslint";
import { Prisma } from "@/lib/generated/prisma/client";
import {
  allocateMoney,
  fromKobo,
  lineTotal,
  money,
  moneyString,
  MoneyParseError,
  quantityString,
  roundMoney,
  sumMoney,
  toKobo,
  zLitres,
  zMoney,
  zUnitPrice,
} from "@/lib/shared/money";
import { addDays, businessDateOf, businessDayWindow, daysBetween, fromDbDate, parseBusinessDate, toDbDate, zBusinessDate, type BusinessDate } from "@/lib/shared/time";
import { moneySelectors } from "../../eslint/money-rules.mjs";

describe("money primitives (DM-001)", () => {
  it("parses strings, numbers and Prisma decimals exactly", () => {
    expect(money("1,250.50").toFixed()).toBe("1250.5");
    expect(money(0.1).plus(money(0.2)).toFixed()).toBe("0.3");
    expect(money(new Prisma.Decimal("99.995")).toFixed()).toBe("99.995");
    expect(() => money("12abc")).toThrow(MoneyParseError);
    expect(() => money(Number.NaN)).toThrow(MoneyParseError);
    expect(() => money(Infinity)).toThrow(MoneyParseError);
    expect(() => money("")).toThrow(MoneyParseError);
  });

  it("rounds half-even at the line", () => {
    expect(roundMoney("2.345").toFixed(2)).toBe("2.34");
    expect(roundMoney("2.355").toFixed(2)).toBe("2.36");
    expect(roundMoney("-2.345").toFixed(2)).toBe("-2.34");
    // 33.3333 L at ₦897.5/L = 29916.63675 → 29916.64
    expect(lineTotal("897.5", "33.3333").toFixed(2)).toBe("29916.64");
    expect(moneyString(12)).toBe("12.00");
    expect(quantityString("1.0005")).toBe("1.000");
  });

  it("sums without float drift", () => {
    const tenths = Array.from({ length: 10 }, () => 0.1);
    expect(tenths.reduce((a, b) => a + b, 0)).not.toBe(1);
    expect(sumMoney(tenths).toFixed()).toBe("1");
    expect(sumMoney([null, "5", undefined, new Prisma.Decimal("2.5")]).toFixed()).toBe("7.5");
  });

  it("allocates so parts add back exactly", () => {
    const parts = allocateMoney("100", [1, 1, 1]);
    expect(parts.map((p) => p.toFixed(2))).toEqual(["33.34", "33.33", "33.33"]);
    expect(sumMoney(parts).toFixed(2)).toBe("100.00");
    for (let i = 0; i < 200; i++) {
      const amount = ((i * 7919) % 100000) / 100;
      const weights = [i % 5, (i * 3) % 7, 1 + (i % 4)];
      expect(sumMoney(allocateMoney(amount, weights)).toFixed(2)).toBe(roundMoney(amount).toFixed(2));
    }
    expect(() => allocateMoney(10, [0, 0])).toThrow(MoneyParseError);
    expect(() => allocateMoney(10, [-1, 2])).toThrow(MoneyParseError);
  });

  it("converts to and from kobo", () => {
    expect(toKobo("1234.565")).toBe(BigInt(123456));
    expect(fromKobo(BigInt(123456)).toFixed(2)).toBe("1234.56");
  });

  it("zMoney accepts strings or numbers and returns a Decimal", () => {
    const s = zMoney();
    expect(s.parse("1,000.25").toFixed(2)).toBe("1000.25");
    expect(s.parse(5).toFixed(2)).toBe("5.00");
    expect(s.safeParse("1.005").success).toBe(false);
    expect(s.safeParse("-1").success).toBe(false);
    expect(s.safeParse("abc").success).toBe(false);
    expect(s.safeParse("99999999999999999").success).toBe(false);
    expect(zMoney({ nonNegative: false }).parse("-1").toFixed()).toBe("-1");
    expect(zMoney({ positive: true }).safeParse(0).success).toBe(false);
    expect(zMoney({ min: 100, max: 200 }).safeParse(250).success).toBe(false);
    const err = zMoney({ label: "Cash counted" }).safeParse("x");
    expect(err.success ? "" : err.error.issues[0].message).toBe("Cash counted must be a number");
    expect(zUnitPrice().parse("897.1234").toFixed()).toBe("897.1234");
    expect(zUnitPrice().safeParse("897.12345").success).toBe(false);
    expect(zLitres().parse("33000.125").toFixed()).toBe("33000.125");
    expect(zLitres().safeParse("1.2345").success).toBe(false);
  });
});

describe("business dates (DM-001)", () => {
  it("validates calendar dates", () => {
    expect(parseBusinessDate("2026-02-28")).toBe("2026-02-28");
    expect(parseBusinessDate("2026-02-30")).toBeNull();
    expect(parseBusinessDate("2026-2-3")).toBeNull();
    expect(zBusinessDate().safeParse("2026-13-01").success).toBe(false);
    expect(zBusinessDate().parse(" 2026-12-23 ")).toBe("2026-12-23");
  });

  it("computes the date in the tenant time zone", () => {
    // 23:30 UTC on the 22nd is 00:30 on the 23rd in Lagos (UTC+1).
    const at = new Date("2026-12-22T23:30:00Z");
    expect(businessDateOf(at)).toBe("2026-12-23");
    expect(businessDateOf(at, "UTC")).toBe("2026-12-22");
    const { start, end } = businessDayWindow("2026-12-23" as BusinessDate);
    expect(start.toISOString()).toBe("2026-12-22T23:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-23T23:00:00.000Z");
  });

  it("does date arithmetic and DB conversion", () => {
    const d = "2026-12-31" as BusinessDate;
    expect(addDays(d, 1)).toBe("2027-01-01");
    expect(daysBetween(d, "2027-01-30" as BusinessDate)).toBe(30);
    expect(fromDbDate(toDbDate(d))).toBe(d);
  });
});

describe("no-Number-on-money lint (DM-001)", () => {
  const linter = new Linter({ configType: "flat" });
  const lint = (code: string) =>
    linter.verify(code, [{ languageOptions: { ecmaVersion: 2022, sourceType: "module" }, rules: { "no-restricted-syntax": ["error", ...moneySelectors] } }]).length;

  it("flags numbers made from money", () => {
    expect(lint("const a = Number(amount);")).toBe(1);
    expect(lint("const a = Number(row.totalAmount);")).toBe(1);
    expect(lint("const a = parseFloat(body.pricePerLiter);")).toBe(1);
    expect(lint("const a = +order.paymentPaid;")).toBe(1);
  });

  it("leaves other numbers alone", () => {
    expect(lint("const a = Number(page); const b = Number(row.count); const c = +limit;")).toBe(0);
  });
});
