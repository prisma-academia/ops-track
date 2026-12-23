// Pure helpers for the station detail page (UX-008). Shared by the server
// sections and the client islands.

export type StationLedgerSummary = {
  expectedRevenue: number;
  totalReceived: number;
  balance: number;
  overpayment: number;
  underpayment: number;
  totalSalesCount: number;
  varianceItems?: unknown[];
};

export const PRODUCTS = ["PMS", "AGO", "DPK", "LPG"] as const;

/** Grouped amount with two decimals, fixed locale so server and browser agree. */
export function naira(value: number, opts: { min?: number; max?: number } = {}) {
  return `₦${value.toLocaleString("en-NG", {
    minimumFractionDigits: opts.min ?? 2,
    maximumFractionDigits: opts.max ?? Math.max(opts.min ?? 2, 2),
  })}`;
}

export function groupNumber(value: number) {
  return value.toLocaleString("en-NG");
}

type Person = { firstName?: string | null; lastName?: string | null; email: string };

export function managerNames(staff: Person[] | null | undefined) {
  const managers = Array.isArray(staff) ? staff : [];
  if (managers.length === 0) return "Unassigned";
  return managers.map((m) => `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || m.email).join(", ");
}

/** The newest price per product (by effectiveFrom). */
export function latestPrices(
  priceControls: { productType: string; pricePerLiter: number | string; effectiveFrom: string | Date }[] | null | undefined,
) {
  const latest: Record<string, number | string> = {};
  const sorted = [...(priceControls ?? [])].sort(
    (a, b) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime(),
  );
  for (const pc of sorted) {
    if (!latest[pc.productType]) latest[pc.productType] = pc.pricePerLiter;
  }
  return latest;
}

export function stationAddress(station: { ward?: string | null; lga?: string | null; location?: string | null }) {
  return [station.ward, station.lga, station.location].filter(Boolean).join(" / ") || "N/A";
}

type Coordinate = number | string | null | undefined;

/** "LAT 9.000000 · LON 7.000000 · ALT 450.0m", or null when no coordinate is set. */
export function stationGps(station: { latitude?: Coordinate; longitude?: Coordinate; altitude?: Coordinate }) {
  if (station.latitude == null && station.longitude == null && station.altitude == null) return null;
  return [
    station.latitude != null ? `LAT ${Number(station.latitude).toFixed(6)}` : null,
    station.longitude != null ? `LON ${Number(station.longitude).toFixed(6)}` : null,
    station.altitude != null ? `ALT ${Number(station.altitude).toFixed(1)}m` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

export type LedgerTone = "shortfall" | "surplus" | "reconciled";

/** A negative balance means less money came in than the sales expected. */
export function ledgerView(ledger: StationLedgerSummary | null | undefined) {
  const balance = ledger?.balance ?? 0;
  const tone: LedgerTone = balance < 0 ? "shortfall" : balance > 0 ? "surplus" : "reconciled";
  const surplus = tone === "surplus";
  return {
    tone,
    expected: ledger?.expectedRevenue ?? 0,
    received: ledger?.totalReceived ?? 0,
    gapTitle: surplus ? "Surplus" : "Shortfall",
    gapAmount: surplus ? ledger?.overpayment ?? 0 : ledger?.underpayment ?? 0,
  };
}

type TankStock = { productType?: string | null; currentLiters?: number | string | null; capacity?: number | string | null };

export function tankTotals(tanks: TankStock[] | null | undefined) {
  const list = Array.isArray(tanks) ? tanks : [];
  const byProduct: Record<string, number> = {};
  let volume = 0;
  let capacity = 0;
  for (const tank of list) {
    const litres = Number(tank.currentLiters || 0);
    if (tank.productType) byProduct[tank.productType] = (byProduct[tank.productType] || 0) + litres;
    volume += litres;
    capacity += Number(tank.capacity || 0);
  }
  return { byProduct, volume, capacity };
}

export function tankEquipment(tankId: string, pumps: { tankId: string; nozzles?: unknown[] }[]) {
  const tankPumps = pumps.filter((p) => p.tankId === tankId);
  return { pumps: tankPumps.length, nozzles: tankPumps.reduce((sum, p) => sum + (p.nozzles?.length ?? 0), 0) };
}

export function saleRevenue(sale: { amountPos: number | string; amountTransfer: number | string }) {
  return Number(sale.amountPos) + Number(sale.amountTransfer);
}

/** Waybill rows come from two list shapes; read the product, date and litres from either. */
export function waybillSummary(wb: {
  productType?: string | null;
  dispatchedAt?: string | null;
  litersToDispense?: number | string | null;
  litersReceived?: number | string | null;
  waybill?: { productType?: string | null; dispatchedAt?: string | null } | null;
}) {
  return {
    productType: wb.waybill?.productType || wb.productType || "PMS",
    dispatchedAt: wb.waybill?.dispatchedAt || wb.dispatchedAt || null,
    litres: Number(wb.litersToDispense || wb.litersReceived || 0),
  };
}

export const STATUS_PILL: Record<string, string> = {
  APPROVED: "text-emerald-600 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30",
  REJECTED: "text-rose-600 border-rose-200 bg-rose-50 dark:bg-rose-950/30",
};
export const PENDING_PILL = "text-amber-600 border-amber-200 bg-amber-50 dark:bg-amber-950/30";

export function statusPill(status: string | null | undefined) {
  return (status && STATUS_PILL[status]) || PENDING_PILL;
}
