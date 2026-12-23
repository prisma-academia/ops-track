import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireClientPage } from "@/lib/auth/page-guards";
import { clientCan } from "@/lib/auth/permissions";
import { PortalShell } from "../_components/portal-shell";
import { ClientPortalDashboard } from "./client-portal-dashboard";
import { AccountApplication } from "./account-application";
import { FillApprovals } from "./fill-approvals";
import { DriverPumpAccess } from "./driver-pump-access";
import { ClientInvoices } from "./client-invoices";
import { clientWeeklyActivity } from "@/lib/client-portal/weekly-activity";
import { tenantFormatPrefs } from "@/lib/format/tenant";

export default async function ClientDashboardPage() {
  const actor = await requireClientPage();

  const [client, tenant] = await Promise.all([
    prisma.client.findUnique({
      where: { id: actor.clientId },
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
          where: { isActive: true },
          orderBy: { createdAt: "desc" },
        },
        drivers: {
          where: { isActive: true },
          orderBy: { createdAt: "desc" },
        },
        fuelOrders: {
          orderBy: { createdAt: "desc" },
          take: 20,
          include: {
            station: { select: { name: true, code: true } },
            vehicle: { select: { plateNumber: true } },
            driver: { select: { fullName: true } },
          },
        },
        walletLedgers: {
          orderBy: { createdAt: "desc" },
          take: 20,
        },
      },
    }),
    prisma.tenant.findUnique({ where: { id: actor.tenantId } }),
  ]);

  if (!client || !tenant) redirect("/auth/login");

  // UX-007 / UX-008: real week-on-week figures, in the tenant time zone.
  const { timeZone } = await tenantFormatPrefs(actor.tenantId);
  const weekly = await clientWeeklyActivity(actor.tenantId, client.id, timeZone);

  const serializedClient = {
    ...client,
    depositBalance: Number(client.depositBalance),
    outstandingDebt: Number(client.outstandingDebt),
    creditLimit: Number(client.creditLimit),
    dailyMaxLiters: client.dailyMaxLiters ? Number(client.dailyMaxLiters) : null,
    vehicles: client.vehicles.map((v) => ({
      ...v,
      tankCapacity: Number(v.tankCapacity),
      dailyLimitLiters: v.dailyLimitLiters ? Number(v.dailyLimitLiters) : null,
      createdAt: v.createdAt.toISOString(),
    })),
    drivers: (client.drivers || []).map((d) => ({
      ...d,
      createdAt: d.createdAt.toISOString(),
    })),
    fuelOrders: client.fuelOrders.map((o) => ({
      ...o,
      liters: Number(o.liters),
      pricePerLiter: Number(o.pricePerLiter),
      totalAmount: Number(o.totalAmount),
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
    <PortalShell actor={actor} title={tenant.name} postpaid={client.billingModel === "POSTPAID"}>
      <AccountApplication tenantName={tenant.name} />
      {client.accountStage === "ACTIVE" ? (
        <>
          {/* COM-003: only roles that may approve fills or show pump codes see these. */}
          {clientCan(actor, "approve") ? <FillApprovals /> : null}
          {clientCan(actor, "fleet") ? <DriverPumpAccess drivers={client.drivers.map((d) => ({ id: d.id, fullName: d.fullName }))} /> : null}
        </>
      ) : null}
      {client.billingModel === "POSTPAID" ? <ClientInvoices tenantId={actor.tenantId} clientId={client.id} tenantName={tenant.name} /> : null}
      <ClientPortalDashboard client={serializedClient} tenantName={tenant.name} weekly={weekly} canManageFleet={clientCan(actor, "fleet")} />
    </PortalShell>
  );
}
