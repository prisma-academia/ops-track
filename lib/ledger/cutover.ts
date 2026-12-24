import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { buildCostBook, type StationPnlSaleInput } from "@/lib/station/pnl";
import { cashPosition } from "@/lib/station/cash";
import { transporterBalance } from "@/lib/fleet/settlement";
import { formatSupplierRow } from "@/lib/fleet/suppliers";
import { money, moneyString, quantity, roundMoney } from "@/lib/shared/money";
import { toDbDate, type BusinessDate } from "@/lib/shared/time";
import { DEFAULT_CHART } from "./chart";
import { postEvent } from "./events";
import { openingBalances, type OpeningLine } from "./posting-rules";
import { assertFeeVarianceSigned } from "./fee-variance";

/**
 * DM-009 (cut-over): strike opening balances at a date, then let events post
 * from there. The proposal is built from what the app already knows (client
 * debts and wallets, supplier balances and deposits, transporter balances,
 * station cash, stock in tanks at
 * weighted-average landed cost, product on trucks in transit and product
 * ordered but not yet lifted at the depot) plus a zero line per bank account for finance
 * to fill from statements. Finance reviews and edits before posting; anything
 * that doesn't balance goes to opening balance equity. Posting is once only.
 */
export type ProposedLine = OpeningLine & { label: string; source: string };

/** Accounts an opening balance may use: balance sheet only, not the balancing account. */
export const OPENING_CODES = new Set(DEFAULT_CHART.filter((a) => (a.type === "ASSET" || a.type === "LIABILITY" || a.type === "EQUITY") && a.code !== "3900").map((a) => a.code));

export async function cutoverStatus(tenantId: string) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { ledgerCutoverDate: true } });
  const journal = await prisma.journal.findFirst({ where: { tenantId, sourceType: "OpeningBalance", status: "POSTED", reversalOfId: null }, select: { id: true, number: true, businessDate: true } });
  return { cutoverDate: tenant?.ledgerCutoverDate?.toISOString().slice(0, 10) ?? null, journal };
}

async function stockLines(tenantId: string, asOf: BusinessDate): Promise<ProposedLine[]> {
  const tanks = await prisma.tank.findMany({ where: { tenantId, status: "ACTIVE", currentLiters: { gt: 0 } }, select: { stationId: true, productType: true, currentLiters: true, station: { select: { name: true } } } });
  if (!tanks.length) return [];
  const end = new Date(toDbDate(asOf).getTime() + 86_400_000);
  const [allocations, sold] = await Promise.all([
    prisma.waybillAllocation.findMany({ where: { tenantId, deliveredAt: { not: null, lt: end } }, select: { stationId: true, costPerLiter: true, litersToDispense: true, litersReceived: true, transportationCost: true, deliveredAt: true, waybill: { select: { productType: true } } } }),
    prisma.salesLog.findMany({ where: { tenantId, status: "APPROVED", isDebtRepayment: false, logDate: { lte: toDbDate(asOf) } }, select: { stationId: true, productType: true, litersSold: true, pricePerLiter: true, logDate: true } }),
  ]);
  // One zero-litre probe per station and product, at the cut-over: the running average landed cost.
  const groups = new Map<string, { stationId: string; station: string; product: string; litres: ReturnType<typeof quantity> }>();
  for (const t of tanks) {
    const k = `${t.stationId}|${t.productType}`;
    const g = groups.get(k) ?? { stationId: t.stationId, station: t.station.name, product: t.productType as string, litres: quantity(0) };
    g.litres = g.litres.plus(quantity(String(t.currentLiters)));
    groups.set(k, g);
  }
  const probes = new Map<string, StationPnlSaleInput>();
  for (const [k, g] of groups) probes.set(k, { stationId: g.stationId, productType: g.product, litersSold: 0, pricePerLiter: 0, logDate: new Date(end.getTime() - 1) });
  const sales: StationPnlSaleInput[] = [...sold.map((s) => ({ ...s, productType: s.productType as string })), ...probes.values()];
  const book = buildCostBook(allocations.map((a) => ({ ...a, waybill: { productType: a.waybill.productType as string } })), sales);
  return [...groups].map(([k, g]) => {
    const unit = book.unitCost(probes.get(k)!);
    return {
      code: "1300", side: "debit" as const, amount: moneyString(roundMoney(money(unit ?? 0).times(g.litres))),
      stationId: g.stationId, productCode: g.product, litres: g.litres.toFixed(3),
      label: `${g.station}: ${g.product} in tanks (${g.litres.toFixed(0)} L)`,
      source: unit === null ? "Tank levels; no landed cost on record, enter the value" : `Tank levels at ₦${money(unit).toFixed(2)}/L average landed cost`,
    };
  });
}

/**
 * Product on the road and at the depot at the cut-over, at order cost
 * (price + loading per litre). In transit (1310): trips loaded before the end
 * of the day and not yet finished then. At the depot (1320): litres ordered
 * (less supplier shortage) not yet loaded on a trip. The supplier line (2000)
 * carries the full order value less payments, so the unlifted litres are
 * the asset on the other side of it.
 */
async function productOnTheWay(tenantId: string, asOf: BusinessDate): Promise<ProposedLine[]> {
  const end = new Date(toDbDate(asOf).getTime() + 86_400_000);
  const [trips, orders] = await Promise.all([
    prisma.transport.findMany({
      where: { tenantId, createdAt: { lt: end }, AND: [{ OR: [{ status: "IN_TRANSIT" }, { completedAt: { gte: end } }] }, { OR: [{ cancelledAt: null }, { cancelledAt: { gte: end } }] }] },
      select: { litersCarried: true, productType: true, order: { select: { productType: true, pricePerLitre: true, loadingCostPerLitre: true } } },
    }),
    prisma.order.findMany({
      where: { tenantId, createdAt: { lt: end }, status: { notIn: ["CANCELLED", "REJECTED", "DRAFT"] } },
      select: { productType: true, litersOrdered: true, supplierShortageLiters: true, pricePerLitre: true, loadingCostPerLitre: true, supplierId: true, supplier: true, supplierRecord: { select: { name: true } }, transports: { where: { createdAt: { lt: end }, status: { not: "CANCELLED" } }, select: { litersCarried: true } } },
    }),
  ]);
  const lines: ProposedLine[] = [];
  const transit = new Map<string, { litres: ReturnType<typeof quantity>; value: ReturnType<typeof money>; unpriced: boolean }>();
  for (const trip of trips) {
    const product = String(trip.productType ?? trip.order?.productType ?? "PMS");
    const g = transit.get(product) ?? { litres: quantity(0), value: money(0), unpriced: false };
    const litres = quantity(String(trip.litersCarried));
    g.litres = g.litres.plus(litres);
    if (trip.order) g.value = g.value.plus(money(String(trip.order.pricePerLitre)).plus(money(String(trip.order.loadingCostPerLitre))).times(litres));
    else g.unpriced = true;
    transit.set(product, g);
  }
  for (const [product, g] of transit) {
    if (g.litres.lte(0)) continue;
    lines.push({ code: "1310", side: "debit", amount: moneyString(roundMoney(g.value)), productCode: product, litres: g.litres.toFixed(3), label: `${product} on trucks in transit (${g.litres.toFixed(0)} L)`, source: g.unpriced ? "Trips under way; some have no order, enter their value" : "Trips under way at order cost" });
  }
  const depot = new Map<string, { supplierId: string | null; name: string; product: string; litres: ReturnType<typeof quantity>; value: ReturnType<typeof money> }>();
  for (const o of orders) {
    const lifted = o.transports.reduce((s, tr) => s.plus(quantity(String(tr.litersCarried))), quantity(0));
    const open = quantity(String(o.litersOrdered)).minus(quantity(String(o.supplierShortageLiters))).minus(lifted);
    if (open.lte(0)) continue;
    const name = o.supplierRecord?.name ?? o.supplier ?? "Supplier";
    const k = `${o.supplierId ?? name}|${o.productType}`;
    const g = depot.get(k) ?? { supplierId: o.supplierId, name, product: String(o.productType), litres: quantity(0), value: money(0) };
    g.litres = g.litres.plus(open);
    g.value = g.value.plus(money(String(o.pricePerLitre)).plus(money(String(o.loadingCostPerLitre))).times(open));
    depot.set(k, g);
  }
  for (const g of depot.values()) {
    lines.push({ code: "1320", side: "debit", amount: moneyString(roundMoney(g.value)), productCode: g.product, litres: g.litres.toFixed(3), ...(g.supplierId ? { partyType: "Supplier", partyId: g.supplierId } : {}), label: `${g.name}: ${g.product} ordered, not yet lifted (${g.litres.toFixed(0)} L)`, source: "Orders less supplier shortage and litres loaded, at order cost" });
  }
  return lines;
}

/** What the opening balances would be at `asOf`, from the app's records. */
export async function proposeOpeningBalances(tenantId: string, asOf: BusinessDate): Promise<ProposedLine[]> {
  const lines: ProposedLine[] = [];
  const [clients, transporters, stations, banks] = await Promise.all([
    prisma.client.findMany({ where: { tenantId, OR: [{ outstandingDebt: { gt: 0 } }, { depositBalance: { gt: 0 } }] }, select: { id: true, companyName: true, outstandingDebt: true, depositBalance: true } }),
    prisma.transporter.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    prisma.station.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    prisma.bankAccount.findMany({ where: { tenantId, isActive: true }, select: { bankName: true, accountName: true, accountNumber: true } }),
  ]);
  for (const b of banks) lines.push({ code: "1100", side: "debit", amount: "0.00", memo: `${b.bankName} ${b.accountNumber.slice(-4)}`, label: `${b.bankName} · ${b.accountName} (…${b.accountNumber.slice(-4)})`, source: "Enter the statement balance" });
  for (const s of stations) {
    const cash = await cashPosition(tenantId, s.id);
    if (cash.inHand > 0) lines.push({ code: "1000", side: "debit", amount: moneyString(cash.inHand), stationId: s.id, label: `${s.name}: cash on hand`, source: "Cash collected less lodged and cash expenses" });
    if (cash.awaitingBank.amount > 0) lines.push({ code: "1010", side: "debit", amount: moneyString(cash.awaitingBank.amount), stationId: s.id, label: `${s.name}: lodgements not yet in the bank`, source: "Lodgements recorded, not confirmed" });
  }
  for (const c of clients) {
    if (money(String(c.outstandingDebt)).gt(0)) lines.push({ code: "1200", side: "debit", amount: moneyString(String(c.outstandingDebt)), partyType: "Client", partyId: c.id, label: `${c.companyName}: owes`, source: "Client balance" });
    if (money(String(c.depositBalance)).gt(0)) lines.push({ code: "2100", side: "credit", amount: moneyString(String(c.depositBalance)), partyType: "Client", partyId: c.id, label: `${c.companyName}: wallet credit`, source: "Client wallet" });
  }
  const asOfEnd = new Date(toDbDate(asOf).getTime() + 86_400_000);
  for (const t of transporters) {
    const bal = await transporterBalance(tenantId, t.id, asOfEnd);
    const v = money(bal.balance);
    if (v.gt(0)) lines.push({ code: "2010", side: "credit", amount: moneyString(v), partyType: "Transporter", partyId: t.id, label: `${t.name}: we owe`, source: "Approved settlements less payments" });
    if (v.lt(0)) lines.push({ code: "1220", side: "debit", amount: moneyString(v.negated()), partyType: "Transporter", partyId: t.id, label: `${t.name}: owes us`, source: "Deductions over fees" });
  }
  const suppliers = await prisma.supplier.findMany({
    where: { tenantId },
    select: {
      id: true, name: true, supplierType: true, outstandingBalance: true, depositBalance: true,
      orders: { select: { litersOrdered: true, pricePerLitre: true, loadingCostPerLitre: true, supplierShortageLiters: true, paymentPaid: true, transports: { select: { deliveries: { select: { litersReceived: true } } } } } },
    },
  });
  for (const sup of suppliers) {
    const row = formatSupplierRow(sup);
    if (row.outstandingBalance > 0) lines.push({ code: "2000", side: "credit", amount: moneyString(row.outstandingBalance), partyType: "Supplier", partyId: sup.id, label: `${sup.name}: we owe`, source: "Order value less payments" });
    if (row.depositBalance > 0) lines.push({ code: "1400", side: "debit", amount: moneyString(row.depositBalance), partyType: "Supplier", partyId: sup.id, label: `${sup.name}: deposit held`, source: "Supplier deposit" });
  }
  lines.push(...(await stockLines(tenantId, asOf)));
  lines.push(...(await productOnTheWay(tenantId, asOf)));
  return lines;
}

/** Post the reviewed opening balances and set the cut-over. Once per tenant. */
export async function postOpeningBalances(input: { tenantId: string; asOf: BusinessDate; lines: OpeningLine[]; userId: string }) {
  const bad = input.lines.find((l) => !OPENING_CODES.has(l.code));
  if (bad) throw new DomainError(400, "validation_error", `Account ${bad.code} can't take an opening balance; use balance sheet accounts.`);
  const lines = input.lines.filter((l) => !money(l.amount).isZero());
  if (!lines.length) throw new DomainError(400, "validation_error", "Enter at least one opening balance.");
  // `09` §8: finance signs off the transporter fee variance report before the balances are struck.
  await assertFeeVarianceSigned(input.tenantId, input.asOf);
  return prisma.$transaction(async (tx) => {
    // Claim the cut-over first: the update holds the row, so two people posting at once can't both cut over.
    const claimed = await tx.tenant.updateMany({ where: { id: input.tenantId, ledgerCutoverDate: null }, data: { ledgerCutoverDate: toDbDate(input.asOf) } });
    if (!claimed.count) throw new DomainError(409, "ledger_cutover_done", "Opening balances are already posted. Correct them with a journal.");
    const journal = await postEvent(openingBalances({ lines }), { tenantId: input.tenantId, businessDate: input.asOf, idempotencyKey: "opening-balances", createdById: input.userId, description: `Opening balances at ${input.asOf}` }, tx);
    return journal!;
  });
}
