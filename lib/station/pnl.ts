/**
 * Station P&L calculations — shared by the overview dashboard and Daily Sales Profit Report.
 * Revenue: litersSold × pricePerLiter (approved sales, excluding debt repayments).
 * Expenses: STATION-context expenses that are not REJECTED (by expense createdAt).
 * Fuel cost (COGS): weighted-average landed cost per station and product (DM-006).
 */

/** Prisma `Decimal` and JSON-serialized numeric fields */
export type DecimalLike = number | string | null | { toString(): string };

export type StationPnlAllocationInput = {
  stationId: string;
  costPerLiter: DecimalLike;
  litersToDispense: DecimalLike;
  litersReceived: DecimalLike;
  transportationCost: DecimalLike;
  deliveredAt: Date | string | null;
  waybill: { productType: string };
};

export type StationPnlSaleInput = {
  stationId: string;
  productType: string;
  litersSold: DecimalLike;
  pricePerLiter: DecimalLike;
  logDate: Date | string;
};

export type StationPnlExpenseInput = {
  amount: DecimalLike;
  createdAt: Date | string;
};

export type ProductVolumeTotals = {
  PMS: number;
  AGO: number;
  DPK: number;
  LPG: number;
};

export type StationPnlTotals = {
  totalRevenue: number;
  totalFuelCost: number;
  totalExpenses: number;
  netProfit: number;
  productVolumeTotals: ProductVolumeTotals;
  /** Litres sold with no cost evidence (no delivery cost known); their cost is counted as 0. */
  uncostedLiters: number;
};

export type StationPnlMonthlyPoint = {
  month: string;
  revenue: number;
  expenses: number;
  fuelCost: number;
};

export type ResolveCostOptions = {
  useBenchmarkCost?: boolean;
  benchmarkCost?: number;
};

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function saleRevenueFromLog(log: {
  litersSold: DecimalLike;
  pricePerLiter: DecimalLike;
}): number {
  const vol = Number(log.litersSold || 0);
  const price = Number(log.pricePerLiter || 0);
  return vol * price;
}

/**
 * DM-006: weighted-average cost (WAC) per station and product.
 *
 * Receipts carry their landed cost (purchase + transport per litre). Walking
 * receipts and sales in time order, each sale is costed at the running
 * average of what is in the tank. Sales before the first known receipt
 * (opening stock) take that first receipt's cost; failing that, the tenant's
 * average for the product. A sale with no cost evidence at all is left
 * uncosted and reported, never guessed (the old 92%-of-price fallback is gone).
 */
export type CostBook = {
  /** Unit cost of a sale passed to the book, or null when nothing is known. */
  unitCost(sale: StationPnlSaleInput): number | null;
  /** Litres among the book's sales with no cost evidence. */
  uncostedLiters: number;
};

const num = (v: DecimalLike) => Number(v ?? 0) || 0;
const time = (d: Date | string) => new Date(d).getTime();

export function landedUnitCost(a: StationPnlAllocationInput): { qty: number; unit: number } | null {
  const base = num(a.costPerLiter);
  const qty = num(a.litersReceived) || num(a.litersToDispense);
  if (base <= 0 || qty <= 0) return null;
  return { qty, unit: base + num(a.transportationCost) / qty };
}

export function buildCostBook(allocations: StationPnlAllocationInput[], sales: StationPnlSaleInput[], options?: ResolveCostOptions): CostBook {
  if (options?.useBenchmarkCost) {
    const fixed = Number(options.benchmarkCost);
    const unit = Number.isFinite(fixed) ? fixed : 0;
    return { unitCost: () => unit, uncostedLiters: 0 };
  }

  type Ev = { t: number; kind: 0 | 1; qty: number; unit?: number; sale?: StationPnlSaleInput };
  const lanes = new Map<string, Ev[]>();
  const tenantAvg = new Map<string, { qty: number; value: number }>();
  const lane = (station: string, product: string) => {
    const k = `${station}|${product}`;
    if (!lanes.has(k)) lanes.set(k, []);
    return lanes.get(k)!;
  };

  for (const a of allocations) {
    const landed = landedUnitCost(a);
    if (!landed || a.deliveredAt == null) continue;
    lane(a.stationId, a.waybill.productType).push({ t: time(a.deliveredAt), kind: 0, qty: landed.qty, unit: landed.unit });
    const agg = tenantAvg.get(a.waybill.productType) ?? { qty: 0, value: 0 };
    agg.qty += landed.qty;
    agg.value += landed.qty * landed.unit;
    tenantAvg.set(a.waybill.productType, agg);
  }
  for (const s of sales) lane(s.stationId, s.productType).push({ t: time(s.logDate), kind: 1, qty: num(s.litersSold), sale: s });

  const costs = new Map<StationPnlSaleInput, number | null>();
  let uncostedLiters = 0;
  for (const [key, events] of lanes) {
    // Receipts before sales at the same moment.
    events.sort((x, y) => x.t - y.t || x.kind - y.kind);
    const product = key.slice(key.indexOf("|") + 1);
    const firstReceipt = events.find((e) => e.kind === 0)?.unit;
    const agg = tenantAvg.get(product);
    const opening = firstReceipt ?? (agg && agg.qty > 0 ? agg.value / agg.qty : null);
    let stock = 0;
    let avg: number | null = null;
    for (const e of events) {
      if (e.kind === 0) {
        avg = avg === null || stock <= 0 ? e.unit! : (stock * avg + e.qty * e.unit!) / (stock + e.qty);
        stock = Math.max(stock, 0) + e.qty;
      } else {
        const unit = avg ?? opening;
        costs.set(e.sale!, unit);
        if (unit === null) uncostedLiters += e.qty;
        stock -= e.qty;
      }
    }
  }
  return { unitCost: (sale) => costs.get(sale) ?? null, uncostedLiters };
}

function emptyProductVolumes(): ProductVolumeTotals {
  return { PMS: 0, AGO: 0, DPK: 0, LPG: 0 };
}

function addProductVolume(totals: ProductVolumeTotals, productType: string, liters: number) {
  if (productType === "PMS") totals.PMS += liters;
  else if (productType === "AGO") totals.AGO += liters;
  else if (productType === "DPK") totals.DPK += liters;
  else if (productType === "LPG") totals.LPG += liters;
}

function localMonthKey(d: Date): string {
  return `${d.getFullYear()}-${d.getMonth()}`;
}

export function aggregateStationPnl(
  sales: StationPnlSaleInput[],
  expenses: StationPnlExpenseInput[],
  allocations: StationPnlAllocationInput[],
  options?: ResolveCostOptions
): StationPnlTotals {
  const book = buildCostBook(allocations, sales, options);
  const productVolumeTotals = emptyProductVolumes();

  let totalRevenue = 0;
  let totalFuelCost = 0;

  for (const sale of sales) {
    const vol = Number(sale.litersSold || 0);
    const price = Number(sale.pricePerLiter || 0);
    const unitCost = book.unitCost(sale) ?? 0;

    totalRevenue += vol * price;
    totalFuelCost += vol * unitCost;
    addProductVolume(productVolumeTotals, sale.productType, vol);
  }

  const totalExpenses = expenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
  const netProfit = totalRevenue - totalFuelCost - totalExpenses;

  return {
    totalRevenue,
    totalFuelCost,
    totalExpenses,
    netProfit,
    productVolumeTotals,
    uncostedLiters: book.uncostedLiters,
  };
}

export function buildStationPnlMonthlySeries(
  sales: StationPnlSaleInput[],
  expenses: StationPnlExpenseInput[],
  allocations: StationPnlAllocationInput[],
  fromDate: Date,
  toDate: Date,
  options?: ResolveCostOptions
): StationPnlMonthlyPoint[] {
  const book = buildCostBook(allocations, sales, options);
  const monthlyMap = new Map<string, StationPnlMonthlyPoint>();

  const mCurr = new Date(fromDate.getFullYear(), fromDate.getMonth(), 1);
  const mEnd = new Date(toDate.getFullYear(), toDate.getMonth(), 1);

  while (mCurr <= mEnd) {
    const key = localMonthKey(mCurr);
    const label = `${MONTH_NAMES[mCurr.getMonth()]} ${mCurr.getFullYear()}`;
    monthlyMap.set(key, { month: label, revenue: 0, expenses: 0, fuelCost: 0 });
    mCurr.setMonth(mCurr.getMonth() + 1);
  }

  for (const sale of sales) {
    const d = new Date(sale.logDate);
    const key = localMonthKey(d);
    const bucket = monthlyMap.get(key);
    if (!bucket) continue;

    const vol = Number(sale.litersSold || 0);
    const price = Number(sale.pricePerLiter || 0);
    const unitCost = book.unitCost(sale) ?? 0;

    bucket.revenue += vol * price;
    bucket.fuelCost += vol * unitCost;
  }

  for (const expense of expenses) {
    const d = new Date(expense.createdAt);
    const key = localMonthKey(d);
    const bucket = monthlyMap.get(key);
    if (!bucket) continue;
    bucket.expenses += Number(expense.amount || 0);
  }

  return Array.from(monthlyMap.values());
}
