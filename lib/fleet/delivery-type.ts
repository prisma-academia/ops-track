import type { DeliveryType } from "@/lib/generated/prisma/client";
import { DomainError } from "@/lib/api/domain-error";

/**
 * FLT-004: the server, not the form, decides what kind of drop a delivery is.
 *
 *   station of an INTERNAL organisation → STATION_RECEIPT, transfer (not a sale)
 *   station of an EXTERNAL organisation → STATION_RECEIPT, sale
 *   customer with a trip                → CUSTOMER_DROP, sale
 *   customer without a trip             → EX_DEPOT_PICKUP, sale
 */
export function classifyDelivery(d: {
  stationId?: string | null;
  customerId?: string | null;
  transportId?: string | null;
  stationOrgType?: "INTERNAL" | "EXTERNAL" | null;
}): { deliveryType: DeliveryType; isTransfer: boolean } {
  if (d.stationId) return { deliveryType: "STATION_RECEIPT", isTransfer: d.stationOrgType === "INTERNAL" };
  return { deliveryType: d.transportId ? "CUSTOMER_DROP" : "EX_DEPOT_PICKUP", isTransfer: false };
}

export const DELIVERY_TYPE_LABEL: Record<DeliveryType, string> = {
  STATION_RECEIPT: "Station receipt",
  CUSTOMER_DROP: "Customer drop",
  EX_DEPOT_PICKUP: "Ex-depot pickup",
};

/**
 * FLT-004 volume rule for one drop: what arrived plus what went back on the
 * truck can't be more than what was despatched (1 L allowed for rounding).
 * Overage found by dipping a station's tanks is handled by the three-way
 * match (INV-001), not here.
 */
export function assertDropVolume(v: { despatched: number; received: number | null; returned: number }) {
  if (v.returned < 0 || v.returned > v.despatched + 1e-3) {
    throw new DomainError(400, "invalid_volume", `Returned can't exceed the ${v.despatched.toLocaleString("en-NG")} L despatched.`);
  }
  if (v.received !== null && v.received + v.returned > v.despatched + 1) {
    throw new DomainError(
      400,
      "invalid_volume",
      `Received (${v.received.toLocaleString("en-NG")} L) plus returned (${v.returned.toLocaleString("en-NG")} L) is more than the ${v.despatched.toLocaleString("en-NG")} L despatched.`,
    );
  }
}
