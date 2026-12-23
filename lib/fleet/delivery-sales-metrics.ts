import { DEFAULT_TIME_ZONE } from "@/lib/format";
import { zonedDashboardRange } from "@/lib/reports/date-range";

/** Aligns fleet overview with Sales Deliveries stats (Volume Sold / Total Expected). */

/**
 * Default reporting window when no date filter is set (matches fleet overview
 * date picker): the last 31 calendar days, today included, in the tenant time
 * zone (UX-007; before, the server zone set the day bounds).
 */
export function getDefaultFleetSalesDateRange(timeZone: string = DEFAULT_TIME_ZONE): { from: Date; to: Date } {
  const { from, to } = zonedDashboardRange({}, timeZone);
  return { from, to };
}

/** `?from&to` (YYYY-MM-DD) as createdAt bounds in the tenant time zone. */
export function resolveDeliveryCreatedAtFilter(
  fromParam?: string,
  toParam?: string,
  timeZone: string = DEFAULT_TIME_ZONE,
): { gte: Date; lte: Date } {
  const { from, to } = zonedDashboardRange({ from: fromParam, to: toParam }, timeZone);
  return { gte: from, lte: to };
}

export function deliveryVolumeSold(delivery: { litersDespatched: unknown }): number {
  return Number(delivery.litersDespatched) || 0;
}

export function deliveryTotalExpected(delivery: { totalExpectedAmount: unknown }): number {
  return Number(delivery.totalExpectedAmount) || 0;
}

export function sumDeliveryVolumeSold(
  deliveries: { litersDespatched: unknown }[]
): number {
  return deliveries.reduce((sum, d) => sum + deliveryVolumeSold(d), 0);
}

export function sumDeliveryTotalExpected(
  deliveries: { totalExpectedAmount: unknown }[]
): number {
  return deliveries.reduce((sum, d) => sum + deliveryTotalExpected(d), 0);
}

export function sumFleetOutflows(transactions: { amount: unknown }[]): number {
  return transactions.reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0);
}
