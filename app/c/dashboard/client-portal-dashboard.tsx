// Server component (UX-008): the client portal dashboard. Read-only sections
// render here; the fleet lists, tabs, modals and chart are client islands.
import { DEFAULT_TIME_ZONE } from "@/lib/format";
import { balanceAmount, EMPTY_WEEKLY_ACTIVITY, orderTotals, type WeeklyActivity } from "./client-dashboard-model";
import { ClientDashboardBanner, ClientMetricCards, type HeroClient } from "./client-dashboard-hero";
import { ClientInsightsCard } from "./client-insights-card";
import { ClientDashboardTabs } from "./client-dashboard-tabs";
import { OverviewPanel, StationsPanel, type AccountClient } from "./client-account-panels";
import { LedgerPanel, OrdersPanel, type FuelOrderRow, type WalletLedgerRow } from "./client-history-panels";
import { FleetProvider } from "./fleet-context";

/* eslint-disable @typescript-eslint/no-explicit-any -- vehicle and driver rows pass through to the islands as is */
export type PortalClient = HeroClient &
  AccountClient & {
    depositBalance: number;
    outstandingDebt: number;
    vehicles: any[];
    drivers: any[];
    fuelOrders: FuelOrderRow[];
    walletLedgers: WalletLedgerRow[];
  };
/* eslint-enable @typescript-eslint/no-explicit-any */

export function ClientPortalDashboard({ client, tenantName, weekly, canManageFleet = true }: { client: PortalClient; tenantName: string; weekly?: WeeklyActivity; canManageFleet?: boolean }) {
  const week = weekly ?? EMPTY_WEEKLY_ACTIVITY(new Date(), DEFAULT_TIME_ZONE);
  const totals = orderTotals(client.fuelOrders);
  const balance = balanceAmount(client);
  const stationCount = client.allowedStations?.length || 0;
  const orderCount = client.fuelOrders?.length || 0;

  return (
    <FleetProvider
      initialVehicles={client.vehicles || []}
      initialDrivers={client.drivers || []}
      billingModel={client.billingModel}
      canManage={canManageFleet}
    >
      <div className="space-y-6">
        <ClientDashboardBanner client={client} tenantName={tenantName} balance={balance} totalVolume={totals.volume} />

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
          <ClientMetricCards client={client} balance={balance} weekly={week} />
          <ClientInsightsCard orders={client.fuelOrders || []} weekly={week} stationCount={stationCount} dailyMaxLiters={client.dailyMaxLiters ?? null} />
        </div>

        <ClientDashboardTabs
          billingModel={client.billingModel}
          stationCount={stationCount}
          orderCount={orderCount}
          panels={{
            overview: <OverviewPanel client={client} tenantName={tenantName} />,
            stations: <StationsPanel client={client} tenantName={tenantName} />,
            orders: <OrdersPanel orders={client.fuelOrders || []} />,
            ledger: <LedgerPanel ledgers={client.walletLedgers || []} />,
          }}
        />
      </div>
    </FleetProvider>
  );
}
