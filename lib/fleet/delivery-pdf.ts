/**
 * UX-010 follow-up: a fleet delivery invoice (or delivery note for a drop to
 * an own station) is the server PDF. The old HTML print view at
 * /admin/fleet/deliveries/<id>/print now redirects here. Client-safe.
 */
export const deliveryPdfHref = (deliveryId: string) => `/api/tenant/documents/delivery/${encodeURIComponent(deliveryId)}?inline=1`;
