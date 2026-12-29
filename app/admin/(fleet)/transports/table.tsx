"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { formatDistanceToNow } from "date-fns";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { formatDestination } from "@/lib/utils";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  CancelCircleIcon,
  CheckmarkCircle02Icon,
  Clock01Icon,
  Location01Icon,
  PackageDeliveredIcon,
  TruckDeliveryIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  ProDateCell,
  ProEntityCell,
  ProLedgerTable,
  ProMetricCell,
  ProRouteProgress,
  ProStatusBadge,
  ProWaitlistProgress,
  type ProBadgeTone,
} from "@/components/pro-table";
import type { TransportLossBreakdownItem } from "@/components/fleet/transport-sales-loss-badges";

export type TransportRow = {
  id: string;
  destination: string;
  sourceDepot?: string;
  transporterName: string;
  truckName: string;
  driverName?: string | null;
  orderReference: string;
  isUnlinked?: boolean;
  status: string;
  productType: string;
  salesCount: number;
  litersSold: number;
  litersLost: number;
  lossBreakdown: TransportLossBreakdownItem[];
  pendingDeliveries: number;
  litersCarried: number;
  createdAt: string;
};

const TRANSPORT_STATUS_META: Record<
  string,
  { label: string; tone: ProBadgeTone; icon: IconSvgElement; routePercent: number }
> = {
  PENDING: {
    label: "Pending",
    tone: "neutral",
    icon: Clock01Icon,
    routePercent: 12,
  },
  IN_TRANSIT: {
    label: "In transit",
    tone: "warning",
    icon: TruckDeliveryIcon,
    routePercent: 58,
  },
  DELIVERED: {
    label: "Delivered",
    tone: "sky",
    icon: PackageDeliveredIcon,
    routePercent: 90,
  },
  COMPLETED: {
    label: "Completed",
    tone: "success",
    icon: CheckmarkCircle02Icon,
    routePercent: 100,
  },
  CANCELLED: {
    label: "Cancelled",
    tone: "danger",
    icon: CancelCircleIcon,
    routePercent: 0,
  },
};

function transportStatusMeta(status: string) {
  return (
    TRANSPORT_STATUS_META[status.toUpperCase()] ?? {
      label: status.replace(/_/g, " ").toLowerCase(),
      tone: "neutral" as ProBadgeTone,
      icon: Clock01Icon,
      routePercent: 20,
    }
  );
}

const columns: ColumnDef<TransportRow>[] = [
  {
    accessorKey: "destination",
    header: "Transporter",
    cell: ({ row }) => {
      const transporter = row.original.transporterName?.trim();
      const hasValidTransporter =
        transporter &&
        transporter.toLowerCase() !== "unknown" &&
        transporter.toLowerCase() !== "unassigned";
      const title = hasValidTransporter ? transporter : "Unassigned Transporter";
      const subtitle = [
        row.original.truckName !== "Unassigned" ? row.original.truckName : null,
        row.original.orderReference !== "Unlinked" ? row.original.orderReference : null,
      ]
        .filter(Boolean)
        .join(" • ") || "Unlinked dispatch";
      const pType = row.original.productType;

      return (
        <ProEntityCell
          title={title}
          subtitle={subtitle}
          leading={
            <Image
              src="/assets/icons/gas-truck.png"
              alt="Transport"
              width={36}
              height={36}
              className="size-full object-contain p-1.5"
            />
          }
          badge={
            pType && pType !== "-" ? (
              <ProStatusBadge
                label={pType}
                tone="neutral"
                showDot={false}
                className="px-1.5 py-0 text-[10px]"
              />
            ) : undefined
          }
        />
      );
    },
  },
  {
    id: "route",
    header: "Route progress",
    cell: ({ row }) => {
      const rawDestination = row.original.destination;
      const dest = formatDestination(rawDestination);
      const source = row.original.sourceDepot || "Depot";
      const meta = transportStatusMeta(row.original.status);
      const isCancelled = row.original.status.toUpperCase() === "CANCELLED";
      const isComplete = row.original.status.toUpperCase() === "COMPLETED";

      return (
        <ProRouteProgress
          origin={source}
          destination={dest}
          percent={meta.routePercent}
          dotClassName={isCancelled ? "bg-rose-500" : isComplete ? "bg-emerald-500" : "bg-teal-500"}
          trackFillClassName={
            isCancelled
              ? "bg-rose-500"
              : isComplete
                ? "bg-emerald-500"
                : "bg-[image:var(--primary-gradient)]"
          }
          pinClassName={
            isCancelled
              ? "text-rose-500"
              : isComplete
                ? "text-emerald-600 dark:text-emerald-400"
                : "text-teal-600 dark:text-teal-400"
          }
          statusIcon={<HugeiconsIcon icon={Location01Icon} size={14} strokeWidth={2} />}
        />
      );
    },
  },
  {
    accessorKey: "litersCarried",
    header: "Volume",
    cell: ({ row }) => (
      <ProMetricCell
        value={`${row.original.litersCarried.toLocaleString()} L`}
        sublabel={row.original.driverName ?? undefined}
      />
    ),
  },
  {
    id: "salesLoss",
    header: "Sold progress",
    cell: ({ row }) => {
      const { litersCarried, litersSold, litersLost } = row.original;
      const pct = litersCarried > 0 ? Math.min(100, Math.round((litersSold / litersCarried) * 100)) : 0;
      const isDone = pct >= 100;
      const hasLoss = litersLost > 0;

      return (
        <ProWaitlistProgress
          label={isDone ? "Fully sold" : hasLoss ? "Sold · loss" : "Sold"}
          percent={pct}
          valueLabel={`${pct}%`}
          dotClassName={isDone ? "bg-emerald-500" : hasLoss ? "bg-rose-500" : "bg-teal-500"}
          barClassName={isDone ? "bg-emerald-500" : hasLoss ? "bg-rose-500" : "bg-foreground"}
        />
      );
    },
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => {
      const meta = transportStatusMeta(row.original.status);
      return (
        <ProStatusBadge
          label={meta.label}
          tone={meta.tone}
          icon={<HugeiconsIcon icon={meta.icon} size={13} strokeWidth={2} />}
        />
      );
    },
  },
  {
    accessorKey: "createdAt",
    header: "Date",
    cell: ({ row }) => {
      const date = new Date(row.original.createdAt);
      return (
        <ProDateCell
          date={date.toLocaleDateString()}
          relative={formatDistanceToNow(date, { addSuffix: true })}
        />
      );
    },
  },
];

export function TransportsTable({
  data,
  filterNode,
  serverPagination,
}: {
  data: TransportRow[];
  filterNode?: React.ReactNode;
  serverPagination?: any;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const handlePageChange = (newPage: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("page", newPage.toString());
    router.push(`?${params.toString()}`);
  };

  const handlePageSizeChange = (newSize: number) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set("take", newSize.toString());
    params.delete("page");
    router.push(`?${params.toString()}`);
  };

  const loadedVolume = data.reduce((sum, row) => sum + row.litersCarried, 0);

  return (
    <TooltipProvider delayDuration={200}>
      <ProLedgerTable
        title="Transports Ledger"
        columns={columns}
        data={data}
        enableRowSelection
        rowHref={(s) => `/admin/transports/${s.id}`}
        filterColumnId="destination"
        searchPlaceholder="Search by destination…"
        filterNode={filterNode}
        summaryRight={
          <span className="text-[11px]">
            Page volume{" "}
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {loadedVolume.toLocaleString()} L
            </span>
          </span>
        }
        {...(serverPagination
          ? {
              serverPagination: {
                ...serverPagination,
                onPageChange: handlePageChange,
                onPageSizeChange: handlePageSizeChange,
              },
            }
          : {})}
      />
    </TooltipProvider>
  );
}
