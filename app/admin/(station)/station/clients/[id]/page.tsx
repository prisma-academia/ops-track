import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { CreditHold } from "./credit-hold";
import { RecordPayment } from "./record-payment";
import { BillingTerms } from "./billing-terms";
import { PaymentCode } from "./payment-code";
import { AccountReview } from "./account-review";
import { PageHeader } from "@/components/shell";
import { ClientResetPasswordAction } from "./reset-action";
import { ClientDetailManager } from "./client-detail-manager";
import { OfflineAllowanceSwitch } from "./offline-allowance";
import { ClientMembers } from "./client-members";
import { listMembers } from "@/lib/client-portal/members";
import { StatementActions } from "@/components/documents/statement-actions";

export default async function ClientDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key);

  const [client, allStations] = await Promise.all([
    prisma.client.findUnique({
      where: { id },
      include: {
        allowedStations: {
          include: {
            station: {
              select: {
                id: true,
                code: true,
                name: true,
                location: true,
                state: true,
              },
            },
          },
        },
        vehicles: {
          orderBy: { createdAt: "desc" },
        },
        drivers: {
          orderBy: { createdAt: "desc" },
        },
        fuelOrders: {
          orderBy: { createdAt: "desc" },
          take: 25,
          include: {
            station: { select: { id: true, name: true, code: true } },
            vehicle: { select: { id: true, plateNumber: true, makeModel: true, fuelType: true } },
            driver: { select: { id: true, fullName: true, phone: true } },
            manager: { select: { id: true, firstName: true, lastName: true, email: true } },
          },
        },
        walletLedgers: {
          orderBy: { createdAt: "desc" },
          take: 25,
        },
      },
    }),
    prisma.station.findMany({
      where: { tenantId: actor.tenantId },
      select: {
        id: true,
        code: true,
        name: true,
        location: true,
        state: true,
      },
      orderBy: { name: "asc" },
    }),
  ]);

  if (!client || client.tenantId !== actor.tenantId) notFound();
  const kycDocs = client.accountStage === "ACTIVE" ? [] : await prisma.clientKycDocument.findMany({ where: { tenantId: actor.tenantId, clientId: client.id }, orderBy: { uploadedAt: "asc" } });
  // COM-003: the client's own portal users, read-only here.
  const members = await listMembers(actor.tenantId, client.id);

  // Serialize BigDecimals / Dates for client component
  const serializedClient = {
    ...client,
    creditHoldAt: client.creditHoldAt?.toISOString() ?? null,
    reviewedAt: client.reviewedAt?.toISOString() ?? null,
    depositBalance: Number(client.depositBalance),
    outstandingDebt: Number(client.outstandingDebt),
    creditLimit: Number(client.creditLimit),
    dailyMaxLiters: client.dailyMaxLiters ? Number(client.dailyMaxLiters) : null,
    approvalThresholdLiters: client.approvalThresholdLiters ? Number(client.approvalThresholdLiters) : null,
    createdAt: client.createdAt.toISOString(),
    lastLoginAt: client.lastLoginAt?.toISOString() ?? null,
    vehicles: client.vehicles.map((v) => ({
      ...v,
      tankCapacity: Number(v.tankCapacity),
      dailyLimitLiters: v.dailyLimitLiters ? Number(v.dailyLimitLiters) : null,
      createdAt: v.createdAt.toISOString(),
      updatedAt: v.updatedAt.toISOString(),
    })),
    drivers: client.drivers.map((d) => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
      updatedAt: d.updatedAt.toISOString(),
    })),
    fuelOrders: client.fuelOrders.map((o) => ({
      ...o,
      liters: Number(o.liters),
      pricePerLiter: Number(o.pricePerLiter),
      totalAmount: Number(o.totalAmount),
      platformFee: Number(o.platformFee),
      odometerReading: o.odometerReading ? Number(o.odometerReading) : null,
      createdAt: o.createdAt.toISOString(),
    })),
    walletLedgers: client.walletLedgers.map((l) => ({
      ...l,
      amount: Number(l.amount),
      balanceBefore: Number(l.balanceBefore),
      balanceAfter: Number(l.balanceAfter),
      createdAt: l.createdAt.toISOString(),
    })),
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title={client.companyName || client.email}
        backHref="/admin/station/clients"
        action={<ClientResetPasswordAction clientId={client.id} />}
      />
      <StatementActions clientId={client.id} />
      <AccountReview clientId={client.id} stage={client.accountStage} status={client.status} reason={client.stageReason} docs={kycDocs.map((d) => ({ id: d.id, type: d.type, number: d.number, url: `/api/tenant/clients/${client.id}/kyc/${d.id}`, uploadedAt: d.uploadedAt.toISOString() }))} canEdit={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)} />
      {hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key) ? <RecordPayment clientId={client.id} billingModel={client.billingModel} /> : null}
      <PaymentCode clientId={client.id} code={client.paymentCode} canEdit={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)} />
      {client.billingModel === "POSTPAID" ? (
        <BillingTerms
          clientId={client.id}
          terms={{ creditLimit: Number(client.creditLimit), billingCycleDays: client.billingCycleDays, paymentTermsDays: client.paymentTermsDays, holdAfterDays: client.holdAfterDays }}
          canEdit={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)}
        />
      ) : null}
      {client.billingModel === "POSTPAID" ? (
        <CreditHold clientId={client.id} holdAt={client.creditHoldAt?.toISOString() ?? null} reason={client.creditHoldReason} source={client.creditHoldSource} canEdit={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)} />
      ) : null}
      {client.billingModel === "PREPAID" && client.accountStage === "ACTIVE" ? (
        <OfflineAllowanceSwitch clientId={client.id} enabled={client.offlineAllowance} canEdit={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)} />
      ) : null}
      <ClientMembers members={members} />
      <ClientDetailManager client={serializedClient} allStations={allStations} />
    </div>
  );
}
