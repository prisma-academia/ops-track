import { permanentRedirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { deliveryPdfHref } from "@/lib/fleet/delivery-pdf";

/**
 * UX-010 follow-up: the old HTML print view of a fleet delivery invoice is
 * retired. The URL (and the QR codes and links that still point at it) opens
 * the server PDF instead, which carries the QR verification code and can be
 * shared from the delivery page. Same permission as before (fleet sales read).
 */
export default async function PrintDeliveryInvoicePage({ params }: { params: Promise<{ id: string }> }) {
  await requireTenantPage(PERMISSIONS.TENANT_FLEET_SALES_READ.key);
  const { id } = await params;
  permanentRedirect(deliveryPdfHref(id));
}
