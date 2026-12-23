import { describe, expect, it } from "vitest";
import { normaliseJournal, reversalLines, signedBalance, type DraftJournal } from "@/lib/ledger/journal-rules";
import { sumMoney } from "@/lib/shared/money";

const base: Omit<DraftJournal, "lines"> = { businessDate: "2026-12-20", sourceType: "Test", description: "Test", idempotencyKey: "k" };

describe("DM-002 journal rules", () => {
  it("normalises a balanced journal", () => {
    const j = normaliseJournal({ ...base, lines: [{ accountId: "a", debit: "1,000.10" }, { accountId: "b", credit: 600.05 }, { accountId: "c", credit: "400.05" }, { accountId: "d", debit: 0, credit: 0 }] });
    expect(j.period).toBe("2026-12");
    expect(j.total).toBe("1000.10");
    expect(j.lines.map((l) => [l.lineNo, l.accountId, l.debit, l.credit])).toEqual([
      [1, "a", "1000.10", "0.00"],
      [2, "b", "0.00", "600.05"],
      [3, "c", "0.00", "400.05"],
    ]);
  });

  it("rejects unbalanced, one-sided, two-sided and negative lines", () => {
    expect(() => normaliseJournal({ ...base, lines: [{ accountId: "a", debit: 10 }, { accountId: "b", credit: 9.99 }] })).toThrow(expect.objectContaining({ code: "ledger_unbalanced" }));
    expect(() => normaliseJournal({ ...base, lines: [{ accountId: "a", debit: 10 }] })).toThrow(expect.objectContaining({ code: "ledger_unbalanced" }));
    expect(() => normaliseJournal({ ...base, lines: [{ accountId: "a", debit: 10, credit: 10 }, { accountId: "b", credit: 0 }] })).toThrow(expect.objectContaining({ code: "ledger_bad_line" }));
    expect(() => normaliseJournal({ ...base, lines: [{ accountId: "a", debit: -10 }, { accountId: "b", credit: -10 }] })).toThrow(expect.objectContaining({ code: "ledger_bad_line" }));
    expect(() => normaliseJournal({ ...base, lines: [{ accountId: "a", debit: "x" }, { accountId: "b", credit: 1 }] })).toThrow(expect.objectContaining({ code: "validation_error" }));
    expect(() => normaliseJournal({ ...base, businessDate: "2026-02-30", lines: [] })).toThrow(expect.objectContaining({ code: "validation_error" }));
    expect(() => normaliseJournal({ ...base, idempotencyKey: " ", lines: [] })).toThrow(expect.objectContaining({ code: "validation_error" }));
  });

  it("balanced input stays balanced after rounding (property)", () => {
    for (let i = 1; i <= 300; i++) {
      const parts = [((i * 7919) % 99_999) / 100, ((i * 104729) % 55_555) / 100, ((i * 31) % 777) / 100].filter((x) => x > 0);
      const total = sumMoney(parts).toFixed(2);
      const j = normaliseJournal({ ...base, lines: [{ accountId: "dr", debit: total }, ...parts.map((p, k) => ({ accountId: `cr${k}`, credit: p }))] });
      expect(sumMoney(j.lines.map((l) => l.debit)).equals(sumMoney(j.lines.map((l) => l.credit)))).toBe(true);
      const rev = reversalLines(j.lines);
      expect(sumMoney(rev.map((l) => l.debit)).toFixed(2)).toBe(j.total);
      expect(rev.every((l, k) => l.debit === j.lines[k].credit && l.credit === j.lines[k].debit)).toBe(true);
    }
  });

  it("signs balances by account type", () => {
    expect(signedBalance("ASSET", 100, 30).toFixed(2)).toBe("70.00");
    expect(signedBalance("EXPENSE", 100, 30).toFixed(2)).toBe("70.00");
    expect(signedBalance("REVENUE", 10, 300).toFixed(2)).toBe("290.00");
    expect(signedBalance("LIABILITY", 10, 300).toFixed(2)).toBe("290.00");
  });
});
