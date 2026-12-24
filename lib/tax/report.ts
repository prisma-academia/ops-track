import type { TaxDirection } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { money, moneyString, sumMoney } from "@/lib/shared/money";
import type { Sheet } from "@/lib/format/xlsx";
import { remittancesFor, remittedTotals } from "./remittances";

/**
 * FIN-011: the tax report for a month, from the tax entries (cancelled
 * sources left out). VAT output is what the business charged and owes NRS;
 * WHT credits are what clients withheld (claimed against the business's own
 * tax with their credit notes); WHT payable is what the business withheld
 * from suppliers and must remit.
 */
export const DIRECTION_LABEL: Record<TaxDirection, string> = {
  OUTPUT: "VAT charged on sales",
  WHT_CREDIT: "WHT withheld by clients",
  WHT_PAYABLE: "WHT withheld from suppliers",
};

export const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function taxReport(tenantId: string, period: string) {
  const entries = await prisma.taxEntry.findMany({
    where: { tenantId, period, voidedAt: null },
    orderBy: [{ businessDate: "asc" }, { createdAt: "asc" }],
    take: 5_000,
    select: { id: true, kind: true, direction: true, sourceType: true, sourceId: true, sourceLabel: true, partyType: true, partyName: true, itemCode: true, baseAmount: true, ratePercent: true, taxAmount: true, businessDate: true, journalId: true },
  });
  // FIN-011: what was paid over to NRS for the month.
  const remittances = await remittancesFor(tenantId, period);
  const remitted = remittedTotals(remittances);
  const total = (d: TaxDirection) => moneyString(sumMoney(entries.filter((e) => e.direction === d).map((e) => e.taxAmount.toString())));
  const base = (d: TaxDirection) => moneyString(sumMoney(entries.filter((e) => e.direction === d).map((e) => e.baseAmount.toString())));
  const vatOutput = total("OUTPUT");
  const whtCredit = total("WHT_CREDIT");
  const whtPayable = total("WHT_PAYABLE");
  return {
    period,
    totals: {
      vatOutput, vatTaxable: base("OUTPUT"),
      whtCredit, whtCreditBase: base("WHT_CREDIT"),
      whtPayable, whtPayableBase: base("WHT_PAYABLE"),
      /** No input VAT is tracked yet, so VAT due is the VAT charged. */
      vatDue: vatOutput,
      vatRemitted: remitted.vat,
      vatOutstanding: moneyString(money(vatOutput).minus(money(remitted.vat))),
      whtRemitted: remitted.wht,
      whtOutstanding: moneyString(money(whtPayable).minus(money(remitted.wht))),
    },
    remittances,
    unposted: entries.filter((e) => !e.journalId).length,
    entries: entries.map((e) => ({
      id: e.id,
      date: e.businessDate.toISOString().slice(0, 10),
      kind: e.kind,
      direction: e.direction,
      sourceType: e.sourceType,
      sourceId: e.sourceId,
      sourceLabel: e.sourceLabel,
      partyType: e.partyType,
      partyName: e.partyName,
      itemCode: e.itemCode,
      baseAmount: e.baseAmount.toString(),
      ratePercent: e.ratePercent?.toString() ?? null,
      taxAmount: e.taxAmount.toString(),
      posted: Boolean(e.journalId),
    })),
  };
}

export type TaxReport = Awaited<ReturnType<typeof taxReport>>;

export function taxReportSheet(r: TaxReport): Sheet {
  return {
    name: `Tax ${r.period}`,
    header: ["Date", "Tax", "Type", "Source", "Reference", "Party", "Item", "Base", "Rate %", "Tax", "Posted to ledger"],
    rows: r.entries.map((e) => [
      e.date, e.kind, DIRECTION_LABEL[e.direction], e.sourceType, e.sourceLabel ?? e.sourceId, e.partyName ?? "", e.itemCode ?? "",
      Number(e.baseAmount), e.ratePercent === null ? "" : Number(e.ratePercent), Number(e.taxAmount), e.posted ? "yes" : "no",
    ]),
  };
}
