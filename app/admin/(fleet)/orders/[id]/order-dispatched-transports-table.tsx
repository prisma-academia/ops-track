"use client";

import React, { useMemo, useState, useCallback } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleDot,
  Clock,
  Droplets,
  Layers,
  List,
  Map as MapIcon,
  Route,
  Send,
  ShoppingCart,
  Truck,
  User as UserIcon,
} from "lucide-react";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { formatDistanceToNow } from "date-fns";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn, formatDestination, formatTruckLabel } from "@/lib/utils";
import {
  formatLossTypeLabel,
  formatTransportLiters,
  TransportStatusBadge,
} from "@/components/fleet/transport-sales-loss-badges";
import { feeLegStatusBadge } from "@/components/fleet/transport-fee-breakdown";
import {
  groupTransportLossByType,
  sumTransportLossLiters,
} from "@/lib/fleet/order-volume-metrics";
import { litersDeliveredFromSales } from "@/lib/fleet/transport-report";
import {
  getFeeLegBreakdown,
  type TransportFeeDelivery,
  type TransportFeeTransaction,
  type TransportFeeTransport,
} from "@/lib/fleet/transport-fees";

type DispatchTransport = TransportFeeTransport & {
  status: string;
  createdAt: string | Date;
  litersLost?: unknown;
  litersDelivered?: unknown;
  isOneTime?: boolean | null;
  oneTimeTruckPlate?: string | null;
  oneTimeTransporterName?: string | null;
  truck?: {
    plateNumber?: string | null;
    name?: string | null;
    truckNumber?: string | null;
  } | null;
  transporter?: { name?: string | null } | null;
  deliveries?: TransportFeeDelivery[];
  transactions?: TransportFeeTransaction[];
  lossLogs?: Array<{ lossType?: string; lostQuantity?: unknown }>;
};

function resolveTransporterName(transport: DispatchTransport): string {
  const raw = (
    transport.isOneTime ? transport.oneTimeTransporterName : transport.transporter?.name
  )?.trim();
  if (!raw) return "Unassigned";
  const lower = raw.toLowerCase();
  if (lower === "unknown" || lower === "unassigned") return "Unassigned";
  return raw;
}

export type SubsequentDestinationRow = {
  id: string;
  route: string;
  recipient: string;
  liters: number;
  fee: number;
  feeStatus: "unpaid" | "partial" | "paid" | "not_applicable";
  deliveryId?: string;
};

export type OrderDispatchTableRow = {
  id: string;
  truckLabel: string;
  transporterName: string;
  routeLabel: string;
  litersCarried: number;
  litersSold: number;
  litersLost: number;
  lossBreakdown: { type: string; liters: number }[];
  pendingDeliveries: number;
  status: string;
  createdAt: string;
  subsequent: SubsequentDestinationRow[];
};

function formatFee(amount: number) {
  return `₦${amount.toLocaleString()}`;
}

function buildDispatchRows(
  transports: DispatchTransport[],
  sourceDepot: string | null | undefined,
  originToDepotFee: number
): OrderDispatchTableRow[] {
  return transports.map((transport) => {
    const feeTransactions = (transport.transactions || []).filter(
      (txn) => txn.category === "TRANSPORT_PAYMENT"
    );
    const breakdown = getFeeLegBreakdown(transport, feeTransactions, { originToDepotFee });
    const subsequentFeeRows = breakdown.filter(
      (row) => row.feeLeg === "PRIMARY_TO_SUBSEQUENT" && row.expected > 0
    );
    const deliveries = transport.deliveries || [];
    const primaryDest = formatDestination(transport.destination || "Primary");

    let subsequent: SubsequentDestinationRow[] = subsequentFeeRows.map((row) => {
      const delivery = deliveries.find((d) => d.id === row.deliveryId);
      const liters =
        delivery?.litersReceived != null
          ? Number(delivery.litersReceived)
          : Number(delivery?.litersDespatched || 0);
      const recipient =
        delivery?.station?.name || delivery?.customer?.name || row.label;

      return {
        id: `${transport.id}-${row.deliveryId ?? row.label}`,
        route: `${primaryDest} → ${row.label}`,
        recipient,
        liters,
        fee: row.expected,
        feeStatus: row.status,
        deliveryId: row.deliveryId,
      };
    });

    if (subsequent.length === 0 && deliveries.length > 1) {
      subsequent = deliveries.slice(1).map((delivery) => {
        const recipient =
          delivery.station?.name || delivery.customer?.name || "Secondary stop";
        const liters =
          delivery.litersReceived != null
            ? Number(delivery.litersReceived)
            : Number(delivery.litersDespatched || 0);
        const fee =
          Number(delivery.transportCost || 0) ||
          Number(delivery.transportRate || 0) * liters;

        return {
          id: `${transport.id}-${delivery.id}`,
          route: `${primaryDest} → ${recipient}`,
          recipient,
          liters,
          fee,
          feeStatus: "not_applicable" as const,
          deliveryId: delivery.id,
        };
      });
    }

    const depot = sourceDepot?.trim() || "Depot";
    const litersSold =
      litersDeliveredFromSales(deliveries) || Number(transport.litersDelivered || 0);
    const litersLost = sumTransportLossLiters(transport);
    const lossBreakdown = groupTransportLossByType(transport);
    const pendingDeliveries = deliveries.filter(
      (d) => d.litersReceived === null || d.litersReceived === undefined
    ).length;

    return {
      id: transport.id,
      truckLabel: formatTruckLabel(transport),
      transporterName: resolveTransporterName(transport),
      routeLabel: `${depot} → ${primaryDest}`,
      litersCarried: Number(transport.litersCarried) || 0,
      litersSold,
      litersLost,
      lossBreakdown,
      pendingDeliveries,
      status: transport.status,
      createdAt: new Date(transport.createdAt).toISOString(),
      subsequent,
    };
  });
}

function SubsequentDestinationsPanel({
  rows,
  transportId,
  lossBreakdown,
  litersLost,
}: {
  rows: SubsequentDestinationRow[];
  transportId: string;
  lossBreakdown: { type: string; liters: number }[];
  litersLost: number;
}) {
  return (
    <div className="px-4 sm:px-6 py-4 bg-muted/5 border-b space-y-4">
      {litersLost > 0 ? (
        <div>
          <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider mb-2">
            Loss deductions
          </p>
          <div className="flex flex-wrap gap-2">
            {lossBreakdown.map((item) => (
              <Badge
                key={item.type}
                variant="outline"
                className="gap-1.5 border-rose-200/80 text-rose-800 dark:text-rose-300 dark:border-rose-800/60"
              >
                <AlertTriangle className="size-3" aria-hidden />
                <span className="capitalize">{formatLossTypeLabel(item.type)}</span>
                <span className="font-mono tabular-nums">{formatTransportLiters(item.liters)}</span>
              </Badge>
            ))}
          </div>
        </div>
      ) : null}

      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground">No subsequent destinations from the primary stop.</p>
      ) : (
        <>
          <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-wider">
            Subsequent destinations
          </p>
          <div className="rounded-lg border border-border/60 overflow-hidden bg-card">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead className="text-xs">Recipient</TableHead>
                  <TableHead className="text-xs">Route</TableHead>
                  <TableHead className="text-xs text-right">Volume</TableHead>
                  <TableHead className="text-xs text-right">Transport fee</TableHead>
                  <TableHead className="text-xs text-right">Fee status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((row) => (
                  <TableRow key={row.id} className="text-sm">
                    <TableCell className="font-medium">{row.recipient}</TableCell>
                    <TableCell
                      className="text-muted-foreground text-xs max-w-[200px] truncate"
                      title={row.route}
                    >
                      {row.route}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatTransportLiters(row.liters)}
                    </TableCell>
                    <TableCell className="text-right font-mono tabular-nums">
                      {formatFee(row.fee)}
                    </TableCell>
                    <TableCell className="text-right">{feeLegStatusBadge(row.feeStatus)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      )}

      <div className="flex justify-end">
        <Button variant="outline" size="sm" asChild>
          <Link href={`/admin/transports/${transportId}`}>Open transport</Link>
        </Button>
      </div>
    </div>
  );
}

const OrderTransportsMap = dynamic(() => import("./order-transports-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[360px] w-full items-center justify-center rounded-2xl border bg-muted/30">
      <SpinnerEllipsis />
    </div>
  ),
});

type DepotLookup = {
  id: string;
  name: string;
  latitude: number | null;
  longitude: number | null;
};

const FILTERS = [
  { key: "ALL", label: "View all" },
  { key: "IN_TRANSIT", label: "In transit" },
  { key: "COMPLETED", label: "Completed" },
  { key: "LOSS", label: "Loss" },
  { key: "CANCELLED", label: "Cancelled" },
] as const;

const INITIAL_VISIBLE = 6;

function StatusDot({ status }: { status: string }) {
  const tone =
    status === "COMPLETED"
      ? "text-emerald-500"
      : status === "IN_TRANSIT"
        ? "text-sky-500"
        : status === "LOSS"
          ? "text-rose-500"
          : "text-muted-foreground";
  const Icon = status === "COMPLETED" ? CheckCircle2 : status === "LOSS" ? AlertTriangle : CircleDot;
  return <Icon className={cn("size-4 shrink-0", tone)} aria-hidden />;
}

function Meta({
  icon: Icon,
  children,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2 text-sm", className)}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}

export function OrderDispatchedTransportsTable({
  transports,
  sourceDepot,
  originToDepotFee = 0,
  depots = [],
  actions,
}: {
  transports: DispatchTransport[];
  sourceDepot?: string | null;
  originToDepotFee?: number;
  depots?: DepotLookup[];
  actions?: React.ReactNode;
}) {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("ALL");
  const [view, setView] = useState<"list" | "map">("list");
  const [showAll, setShowAll] = useState(false);

  const rows = useMemo(
    () => buildDispatchRows(transports, sourceDepot, originToDepotFee),
    [transports, sourceDepot, originToDepotFee]
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { ALL: rows.length };
    for (const r of rows) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  const filtered = filter === "ALL" ? rows : rows.filter((r) => r.status === filter);
  const visible = showAll ? filtered : filtered.slice(0, INITIAL_VISIBLE);

  const toggleExpanded = useCallback((id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  return (
    <TooltipProvider delayDuration={200}>
      <section className="rounded-3xl border border-border/60 bg-muted/20 p-2">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-muted/50 px-4 py-2.5">
          <h3 className="flex items-center gap-2 text-base font-semibold">
            <Truck className="size-4 text-primary" />
            Dispatched Transports
            <span className="rounded-full bg-background px-2 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
              {rows.length}
            </span>
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-full bg-background/70 p-1">
              {FILTERS.filter((f) => f.key === "ALL" || (counts[f.key] ?? 0) > 0).map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => {
                    setFilter(f.key);
                    setShowAll(false);
                  }}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
                    filter === f.key && "bg-primary text-primary-foreground hover:text-primary-foreground"
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-0.5 rounded-full bg-background/70 p-1">
              {(
                [
                  { key: "list", icon: List, label: "List view" },
                  { key: "map", icon: MapIcon, label: "Map view" },
                ] as const
              ).map(({ key, icon: Icon, label }) => (
                <button
                  key={key}
                  type="button"
                  aria-label={label}
                  aria-pressed={view === key}
                  onClick={() => setView(key)}
                  className={cn(
                    "grid size-7 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground",
                    view === key && "bg-primary text-primary-foreground hover:text-primary-foreground"
                  )}
                >
                  <Icon className="size-4" />
                </button>
              ))}
            </div>
            {actions}
          </div>
        </div>

        {view === "map" ? (
          <div className="p-2">
            <OrderTransportsMap sourceDepot={sourceDepot} depots={depots} transports={transports} />
          </div>
        ) : filtered.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">
            {rows.length === 0
              ? "No trucks assigned to this order yet."
              : "No transports match this filter."}
          </p>
        ) : (
          <ul className="divide-y divide-border/50 px-2">
            {visible.map((r) => {
              const open = !!expandedIds[r.id];
              const canExpand = r.subsequent.length > 0 || r.litersLost > 0;
              const date = new Date(r.createdAt);
              return (
                <li key={r.id}>
                  <div className="grid items-center gap-x-6 gap-y-2 px-2 py-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                    {/* Transport + route */}
                    <div className="flex min-w-0 gap-3">
                      <div className="flex flex-col items-center gap-1 pt-0.5">
                        <StatusDot status={r.status} />
                        <span className="h-full w-px border-l border-dashed border-border" />
                        <Route className="size-4 text-muted-foreground" />
                      </div>
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate text-sm font-semibold" title={r.truckLabel}>
                            {r.truckLabel}
                          </span>
                          <TransportStatusBadge status={r.status} />
                        </div>
                        <span className="truncate text-sm text-muted-foreground" title={r.routeLabel}>
                          {r.routeLabel}
                        </span>
                      </div>
                    </div>

                    {/* Transporter + stops */}
                    <div className="flex flex-col gap-1.5">
                      <Meta icon={UserIcon} className="font-medium">
                        {r.transporterName}
                      </Meta>
                      <Meta icon={Layers} className="text-muted-foreground">
                        {r.subsequent.length === 0 ? "Primary stop only" : `${r.subsequent.length + 1} stops`}
                      </Meta>
                    </div>

                    {/* Dispatch time + volume */}
                    <div className="flex flex-col gap-1.5">
                      <Meta icon={Send}>
                        {date.toLocaleDateString(undefined, { day: "numeric", month: "short" })}{" "}
                        <span className="text-muted-foreground">
                          {formatDistanceToNow(date, { addSuffix: true })}
                        </span>
                      </Meta>
                      <Meta icon={Droplets} className="font-mono tabular-nums">
                        {formatTransportLiters(r.litersCarried)}
                      </Meta>
                    </div>

                    {/* Sold + loss */}
                    <div className="flex flex-col gap-1.5">
                      <Meta icon={ShoppingCart} className="font-mono tabular-nums">
                        {formatTransportLiters(r.litersSold)} sold
                      </Meta>
                      {r.litersLost > 0 ? (
                        <Meta
                          icon={AlertTriangle}
                          className="font-mono tabular-nums text-rose-600 dark:text-rose-400"
                        >
                          {formatTransportLiters(r.litersLost)} lost
                        </Meta>
                      ) : (
                        <Meta icon={Clock} className="text-muted-foreground">
                          {r.pendingDeliveries > 0 ? `${r.pendingDeliveries} pending` : "No pending"}
                        </Meta>
                      )}
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1.5 md:justify-end">
                      {canExpand ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          className="size-8 rounded-full"
                          onClick={() => toggleExpanded(r.id)}
                          aria-label={open ? "Collapse details" : "Expand details"}
                        >
                          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} />
                        </Button>
                      ) : null}
                      <Button asChild variant="outline" size="icon" className="size-8 rounded-full">
                        <Link href={`/admin/transports/${r.id}`} aria-label="Open transport">
                          <ArrowUpRight className="size-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                  {open ? (
                    <div className="mb-3 overflow-hidden rounded-2xl border border-border/60">
                      <SubsequentDestinationsPanel
                        rows={r.subsequent}
                        transportId={r.id}
                        lossBreakdown={r.lossBreakdown}
                        litersLost={r.litersLost}
                      />
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}

        {view === "list" && filtered.length > INITIAL_VISIBLE ? (
          <div className="flex justify-center px-2 pb-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="rounded-full text-xs"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll ? "Show less" : `Show all ${filtered.length}`}
            </Button>
          </div>
        ) : null}
      </section>
    </TooltipProvider>
  );
}
