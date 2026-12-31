import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FleetStatGroupCard } from "@/app/admin/(fleet)/_components/overview/fleet-stat-group-card";
import type { FleetStatGroup } from "@/app/admin/(fleet)/types";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/client";
import { Fuel, Plus } from "lucide-react";
import Link from "next/link";
import { ClientsTable, type ClientRow } from "./table";

export default async function ClientsPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key);

  const take = 25;
  const skip = 0;

  const [totalCount, activeCount, prepaidCount, balances, vehicleCount, driverCount, orderCount, clients] = await Promise.all([
    prisma.client.count({ where: { tenantId: actor.tenantId } }),
    prisma.client.count({ where: { tenantId: actor.tenantId, status: "ACTIVE" } }),
    prisma.client.count({ where: { tenantId: actor.tenantId, billingModel: "PREPAID" } }),
    prisma.client.aggregate({
      where: { tenantId: actor.tenantId },
      _sum: { depositBalance: true, outstandingDebt: true, creditLimit: true },
    }),
    prisma.clientVehicle.count({ where: { client: { tenantId: actor.tenantId } } }),
    prisma.clientDriver.count({ where: { client: { tenantId: actor.tenantId } } }),
    prisma.clientFuelOrder.count({ where: { client: { tenantId: actor.tenantId } } }),
    prisma.client.findMany({
      where: { tenantId: actor.tenantId },
      orderBy: { createdAt: "desc" },
      take,
      skip,
      select: {
        id: true,
        email: true,
        companyName: true,
        contactPerson: true,
        phone: true,
        status: true,
        billingModel: true,
        depositBalance: true,
        outstandingDebt: true,
        creditLimit: true,
        createdAt: true,
        _count: {
          select: {
            allowedStations: true,
            vehicles: true,
            drivers: true,
            fuelOrders: true,
          },
        },
      },
    }),
  ]);

  const rows: ClientRow[] = clients.map((c) => ({
    id: c.id,
    email: c.email,
    companyName: c.companyName,
    contactPerson: c.contactPerson,
    phone: c.phone,
    status: c.status,
    billingModel: c.billingModel,
    depositBalance: Number(c.depositBalance),
    outstandingDebt: Number(c.outstandingDebt),
    creditLimit: Number(c.creditLimit),
    createdAt: c.createdAt.toISOString(),
    allowedStationsCount: c._count.allowedStations,
    vehiclesCount: c._count.vehicles,
    driversCount: c._count.drivers,
    ordersCount: c._count.fuelOrders,
  }));

  const totalPages = Math.ceil(totalCount / take);
  const initialMeta = {
    page: 1,
    pageSize: take,
    totalCount,
    totalPages,
    hasNextPage: 1 < totalPages,
    hasPreviousPage: false,
  };

  const count = (n: number) => n.toLocaleString("en-NG");
  const naira = (n: unknown) =>
    `₦${Number(n ?? 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;

  const statGroups: FleetStatGroup[] = [
    {
      id: "accounts",
      title: "Accounts",
      hint: "Registered organizations",
      accent: "blue",
      headerIcon: "supplier",
      metrics: [
        { label: "Total clients", value: count(totalCount) },
        { label: "Active", value: count(activeCount) },
        { label: "Inactive", value: count(totalCount - activeCount) },
      ],
    },
    {
      id: "billing",
      title: "Billing Models",
      hint: "How clients pay",
      accent: "violet",
      headerIcon: "sales",
      metrics: [
        { label: "Prepaid", value: count(prepaidCount) },
        { label: "Postpaid", value: count(totalCount - prepaidCount) },
      ],
    },
    {
      id: "balances",
      title: "Balances",
      hint: "Across all accounts",
      accent: "emerald",
      headerIcon: "sales",
      metrics: [
        { label: "Deposits", value: naira(balances._sum.depositBalance) },
        { label: "Outstanding", value: naira(balances._sum.outstandingDebt) },
        { label: "Credit limit", value: naira(balances._sum.creditLimit) },
      ],
    },
    {
      id: "fleet",
      title: "Client Fleet",
      hint: "Vehicles, drivers and orders",
      accent: "amber",
      headerIcon: "transport",
      metrics: [
        { label: "Vehicles", value: count(vehicleCount) },
        { label: "Drivers", value: count(driverCount) },
        { label: "Fuel orders", value: count(orderCount) },
      ],
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground">Corporate Clients</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Manage client accounts, billing, fleet access, and fuel orders.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild className="h-9 gap-2 text-xs">
            <Link href="/admin/station/clients/dispense">
              <Fuel className="size-4" />
              Dispense terminal
            </Link>
          </Button>
          <Button size="sm" asChild className="h-9 gap-2 text-xs">
            <Link href="/admin/station/clients/new">
              <Plus className="size-4" />
              Register client
            </Link>
          </Button>
        </div>
      </div>

      <TooltipProvider delayDuration={200}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {statGroups.map((group) => (
            <FleetStatGroupCard key={group.id} group={group} />
          ))}
        </div>
      </TooltipProvider>

      <ClientsTable initialData={rows} initialMeta={initialMeta} />
    </div>
  );
}
