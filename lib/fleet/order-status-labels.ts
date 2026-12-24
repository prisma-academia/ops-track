/** FLT-001: display names for order statuses (client-safe; no database imports). */
export const ORDER_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PENDING: "Awaiting confirmation",
  CONFIRMED: "Confirmed",
  ASSIGNED: "Lifting",
  IN_TRANSIT: "In transit",
  DELIVERED: "Delivered",
  COMPLETED: "Settled",
  CANCELLED: "Cancelled",
  REJECTED: "Rejected",
  /** FLT-001: derived, never stored: Settled and the last activity is in a closed accounting month (lib/fleet/order-closed.ts). */
  CLOSED: "Closed",
};
