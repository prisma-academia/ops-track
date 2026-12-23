import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { Button } from "@/components/ui/button";
import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import QRCode from "qrcode";
import { DeliveryInvoiceView } from "@/app/admin/(fleet)/deliveries/[id]/delivery-invoice-view";
import { publicUrlForKey, s3Configured } from "@/lib/storage/s3";
import { PrintInvoiceButton } from "@/app/admin/(fleet)/_components/print-invoice-button";

export default async function OrganizationDeliveryInvoicePage({
  params,
}: {
  params: Promise<{ id: string; deliveryId: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_ORGANIZATIONS_READ.key);
  const { id: orgId, deliveryId } = await params;

  // Verify the organization exists and belongs to this tenant
  const org = await prisma.organization.findFirst({
    where: { id: orgId, tenantId: actor.tenantId },
    select: { id: true, name: true },
  });

  if (!org) notFound();

  // Fetch the delivery ensuring it belongs to this organization or station and tenant
  const delivery = await prisma.delivery.findFirst({
    where: {
      id: deliveryId,
      tenantId: actor.tenantId,
      OR: [{ organizationId: orgId }, { station: { organizationId: orgId } }],
    },
    include: {
      tenant: true,
      customer: true,
      station: true,
      organization: true,
      transport: {
        include: {
          transporter: true,
          truck: true,
          driver: true,
          order: true,
        },
      },
      transactions: {
        select: {
          id: true,
          type: true,
          category: true,
          amount: true,
          paymentMethod: true,
          reference: true,
          createdAt: true,
        },
        orderBy: { createdAt: "asc" as const },
      },
    },
  });

  if (!delivery) notFound();

  let logoUrl: string | null = null;
  let signatureUrl: string | null = null;
  if (delivery.tenant?.settingsJson) {
    const settings = delivery.tenant.settingsJson as { logoKey?: string; signatureKey?: string };
    if (settings.logoKey) {
      if (settings.logoKey.startsWith("http")) {
        logoUrl = settings.logoKey;
      } else if (s3Configured()) {
        logoUrl = publicUrlForKey(settings.logoKey);
      }
    }
    if (settings.signatureKey) {
      if (settings.signatureKey.startsWith("http")) {
        signatureUrl = settings.signatureKey;
      } else if (s3Configured()) {
        signatureUrl = publicUrlForKey(settings.signatureKey);
      }
    }
  }

  const headersList = await headers();
  const host = headersList.get("host");
  const protocol = headersList.get("x-forwarded-proto") || (host?.startsWith("localhost") ? "http" : "https");
  const verifyUrl = host ? `${protocol}://${host}/admin/organizations/${orgId}/invoice/${delivery.id}` : null;

  const qrCodeDataUrl = verifyUrl
    ? await QRCode.toDataURL(verifyUrl, { margin: 1, width: 200, color: { dark: "#111827", light: "#ffffff" } })
    : null;

  const recipientName = delivery.station
    ? delivery.station.name
    : delivery.organization
      ? delivery.organization.name
      : delivery.customer
        ? delivery.customer.name
        : org.name;

  const safeDelivery = {
    id: delivery.id,
    createdAt: delivery.createdAt,
    litersDespatched: Number(delivery.litersDespatched),
    litersReceived: delivery.litersReceived !== null ? Number(delivery.litersReceived) : null,
    amountPerLiter: Number(delivery.amountPerLiter),
    totalExpectedAmount: Number(delivery.totalExpectedAmount),
    paymentReceived: Number(delivery.paymentReceived),
    transportCost: Number(delivery.transportCost),
    transportRate: delivery.transportRate ? Number(delivery.transportRate) : null,
    transportCostBorneBy: delivery.transportCostBorneBy,
    status: delivery.status,
    transactions: delivery.transactions.map((t) => ({
      type: t.type,
      category: t.category,
      amount: Number(t.amount),
      paymentMethod: t.paymentMethod,
      reference: t.reference,
      createdAt: t.createdAt.toISOString(),
    })),
    customer: delivery.customer
      ? {
          name: delivery.customer.name,
          address: delivery.customer.address,
          lga: delivery.customer.lga,
          state: delivery.customer.state,
          contactPerson: delivery.customer.contactPerson,
          contactPhone: delivery.customer.contactPhone,
          phone: delivery.customer.phone,
        }
      : null,
    station: delivery.station
      ? {
          name: delivery.station.name,
          code: delivery.station.code,
          location: delivery.station.location,
          lga: delivery.station.lga,
          state: delivery.station.state,
        }
      : null,
    organization: delivery.organization ? { name: delivery.organization.name } : { name: org.name },
    transport: delivery.transport
      ? {
          id: delivery.transport.id,
          destination: delivery.transport.destination,
          productType: delivery.transport.productType,
          isOneTime: delivery.transport.isOneTime,
          oneTimeTruckPlate: delivery.transport.oneTimeTruckPlate,
          oneTimeTransporterName: delivery.transport.oneTimeTransporterName,
          oneTimeDriverName: delivery.transport.oneTimeDriverName,
          transporter: delivery.transport.transporter ? { name: delivery.transport.transporter.name } : null,
          truck: delivery.transport.truck
            ? {
                name: delivery.transport.truck.name,
                plateNumber: delivery.transport.truck.plateNumber,
              }
            : null,
          driver: delivery.transport.driver
            ? {
                firstName: delivery.transport.driver.firstName,
                lastName: delivery.transport.driver.lastName,
                phone: delivery.transport.driver.phone,
              }
            : null,
          order: delivery.transport.order
            ? {
                reference: delivery.transport.order.reference,
                productType: delivery.transport.order.productType,
                sourceDepot: delivery.transport.order.sourceDepot,
              }
            : null,
        }
      : null,
    tenant: delivery.tenant
      ? {
          name: delivery.tenant.name,
          logoUrl,
          signatureUrl,
          email: delivery.tenant.companyEmail,
          phone: delivery.tenant.companyPhone,
          address: [delivery.tenant.addressLine1, delivery.tenant.addressLine2, delivery.tenant.city, delivery.tenant.region]
            .filter(Boolean)
            .join(", ") || null,
        }
      : null,
    qrCodeDataUrl,
  };

  const backHref = `/admin/workspace/organizations/${orgId}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4 print:hidden">
        <div className="flex items-center gap-4">
          <Button variant="outline" size="icon" asChild>
            <Link href={backHref}>
              <ChevronLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <h1 className="text-3xl font-bold tracking-tight">Delivery Invoice</h1>
            <p className="text-muted-foreground mt-1">
              Delivery to {recipientName} • Ref: {delivery.transport?.order?.reference || delivery.id.substring(0, 8).toUpperCase()}
            </p>
          </div>
        </div>
        <PrintInvoiceButton />
      </div>

      <DeliveryInvoiceView delivery={safeDelivery} />
    </div>
  );
}
