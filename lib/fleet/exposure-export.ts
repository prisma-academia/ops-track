import { csvCell } from "@/lib/format/csv";
import type { Exposure } from "@/lib/fleet/depot-exposure";

/**
 * FLT-008 follow-up: the exposure report as CSV: one row per order with
 * product not lifted, money with the supplier or owed to it, or a supplier
 * credit due, then one row per truck carrying product now. Numbers are
 * written as plain numbers (no formula quoting).
 */
type Cell = string | number | null;
const line = (cells: Cell[]) => cells.map((c) => (typeof c === "number" ? String(c) : csvCell(c ?? ""))).join(",") + "\r\n";

export function exposureCsv(x: Exposure): string {
  let out = "\uFEFF" + line(["Section", "Reference", "Depot or destination", "Supplier or truck", "Product", "Ordered or loaded (L)", "Lifted (L)", "Not lifted or on truck (L)", "Value (NGN)", "Paid (NGN)", "Paid, not lifted (NGN)", "Owed to supplier (NGN)", "Credit due (L)", "Credit due (NGN)", "Age (days)"]);
  const seen = new Set<string>();
  for (const o of [...x.orders, ...x.credits]) {
    if (seen.has(o.orderId)) continue;
    seen.add(o.orderId);
    out += line(["order", o.reference ?? o.orderId, o.depot, o.supplier, o.productType, o.ordered, o.lifted, o.unlifted, o.unliftedValue, o.paid, o.paidNotLifted, o.owedToSupplier, o.creditLitres, o.creditValue, o.ageDays]);
  }
  for (const t of x.transit) {
    out += line(["in transit", t.reference ?? t.transportId, t.destination, t.truck ?? "", t.productType, t.loaded, null, t.onTruck, t.value, null, null, null, null, null, t.daysOnRoad]);
  }
  return out;
}
