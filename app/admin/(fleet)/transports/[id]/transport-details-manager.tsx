import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { StatusBadge } from "@/components/ds";
import { formatDestination } from "@/lib/utils";
import { formatTransportStatusLabel } from "@/lib/fleet/transport-loss";
import { FinalizeTransportButton } from "./finalize-transport-dialog";
import { LinkOrderButton, ReopenTransportButton, type LinkableOrder } from "./transport-actions";
import { TransportOverviewTab } from "./transport-overview-tab";
import { TransportDistributionTab, TransportLossesTab, TransportPaymentsTab } from "./transport-record-tabs";
import { summarizeTransport, tripParties, type TripRecord } from "./transport-summary";
import { finalizeView } from "./transport-checks";

/**
 * Trip details (UX-008). A server component: the figures are worked out once
 * here, and only the buttons that change something are client islands.
 */
export function TransportDetailsManager({
  transport,
  orders = [],
  originToDepotFee = 0,
  initialTab = "overview",
}: {
  transport: TripRecord;
  orders?: LinkableOrder[];
  originToDepotFee?: number;
  initialTab?: string;
}) {
  const summary = summarizeTransport(transport);
  const parties = tripParties(transport);
  const deliveries = transport.deliveries || [];
  const lossLogs = transport.lossLogs || [];

  const info: { label: string; value: ReactNode }[] = [
    { label: "Transporter", value: parties.transporter },
    { label: "Truck", value: parties.truck },
    { label: "Driver", value: parties.driver },
    { label: "Product Type", value: transport.productType },
  ];

  return (
    <div className="space-y-6 animate-in fade-in duration-500">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" className="rounded-full" aria-label="Back to transports" asChild>
            <Link href="/admin/fleet/transports">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          </Button>
          <div>
            <h2 className="text-xl font-bold uppercase tracking-widest flex items-center gap-2 text-foreground">
              Trip to {formatDestination(transport.destination)}
              <StatusBadge status={transport.status}>
                {formatTransportStatusLabel(transport.status)}
              </StatusBadge>
            </h2>
            <p className="text-xs text-muted-foreground mt-1">{parties.subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {summary.canReopen && <ReopenTransportButton transportId={transport.id} />}
          {summary.canFinalize && <FinalizeTransportButton transportId={transport.id} view={finalizeView(summary)} />}
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4 p-4 rounded-2xl border bg-card">
        {info.map((item) => (
          <div key={item.label}>
            <p className="text-xs text-muted-foreground uppercase tracking-widest font-semibold">{item.label}</p>
            <p className="text-sm font-medium text-foreground mt-0.5">{item.value}</p>
          </div>
        ))}
        <div>
          <p className="text-xs text-muted-foreground uppercase tracking-widest font-semibold">Order Reference</p>
          <div className="flex items-center gap-2 mt-0.5">
            {transport.order?.reference ? (
              <Link href={`/admin/fleet/orders/${transport.order.id}`} className="text-sm font-medium text-primary hover:underline">
                {transport.order.reference}
              </Link>
            ) : (
              <>
                <span className="text-sm font-medium text-muted-foreground">No order linked</span>
                <LinkOrderButton transportId={transport.id} orders={orders} currentOrderId={transport.orderId} />
              </>
            )}
          </div>
        </div>
      </div>

      <Tabs defaultValue={initialTab} className="w-full">
        <TabsList className="w-full justify-start h-14 bg-muted/50 backdrop-blur-xs rounded-3xl border border-border">
          <TabsTrigger value="overview" className="text-[15px] font-semibold">Overview</TabsTrigger>
          <TabsTrigger value="distribution" className="text-[15px] font-semibold">Distribution ({deliveries.length})</TabsTrigger>
          <TabsTrigger value="losses" className="text-[15px] font-semibold text-red-600 dark:text-red-400">Loss Logs ({lossLogs.length})</TabsTrigger>
          <TabsTrigger value="payments" className="text-[15px] font-semibold">Payments & Expenses ({(transport.transactions || []).length})</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="mt-6 space-y-8">
          <TransportOverviewTab transport={transport} summary={summary} originToDepotFee={originToDepotFee} />
        </TabsContent>
        <TabsContent value="distribution" className="mt-6 space-y-4">
          <TransportDistributionTab deliveries={deliveries} />
        </TabsContent>
        <TabsContent value="losses" className="mt-6 space-y-4">
          <TransportLossesTab
            transportId={transport.id}
            lossLogs={lossLogs}
            canEdit={summary.canFinalize}
            loggedLostVolume={summary.loggedLostVolume}
            loggedLossExpenses={summary.loggedLossExpenses}
            limits={{
              remainingVolume: summary.remainingVolume,
              carriedVolume: summary.carriedVolume,
              maxLosableVolume: summary.maxLosableVolume,
              ratePerLiter: summary.ratePerLiter,
              distributedVolume: summary.distributedVolume,
              loggedLostVolume: summary.loggedLostVolume,
              effectiveLoadedVolume: summary.effectiveLoadedVolume,
            }}
          />
        </TabsContent>
        <TabsContent value="payments" className="mt-6 space-y-4">
          <TransportPaymentsTab transport={transport} />
        </TabsContent>
      </Tabs>
    </div>
  );
}
