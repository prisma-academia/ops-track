"use client";

import type { ColumnDef } from "@tanstack/react-table";
import { formatDistanceToNow } from "date-fns";
import Image from "next/image";
import {
  AlertCircleIcon,
  CheckmarkCircle02Icon,
  PackageDeliveredIcon,
  TruckDeliveryIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  ProDateCell,
  ProEntityCell,
  ProLedgerTable,
  ProMetricCell,
  ProStatusBadge,
  ProStepProgress,
  type ProBadgeTone,
  type ProStepItem,
} from "@/components/pro-table";

export type WaybillRow = {
  id: string;
  number: string;
  status: "DISPATCHED" | "DELIVERED" | "COMPLETED";
  productType: string;
  litersLoaded: number;
  litersReceived: number | null;
  truckPlate: string;
  driverName: string;
  driverPhone: string | null;
  dispatchedAt: string;
  deliveredAt: string | null;
  stations: {
    id: string;
    name: string;
    code: string;
  }[];
  isOneTime?: boolean;
  oneTimeTransporterName?: string | null;
  oneTimeTruckPlate?: string | null;
  oneTimeDriverName?: string | null;
};

const WAYBILL_STATUS_META: Record<
  string,
  { label: string; tone: ProBadgeTone; icon: IconSvgElement }
> = {
  DISPATCHED: {
    label: "Dispatched",
    tone: "warning",
    icon: TruckDeliveryIcon,
  },
  DELIVERED: {
    label: "Delivered",
    tone: "sky",
    icon: PackageDeliveredIcon,
  },
  COMPLETED: {
    label: "Completed",
    tone: "success",
    icon: CheckmarkCircle02Icon,
  },
};

function waybillStepsFor(status: WaybillRow["status"]): ProStepItem[] {
  const isDelivered = status === "DELIVERED" || status === "COMPLETED";
  const isCompleted = status === "COMPLETED";

  return [
    { label: "Dispatched", state: isDelivered ? "done" : "active" },
    { label: "Delivered", state: isCompleted ? "done" : isDelivered ? "active" : "todo" },
    { label: "Completed", state: isCompleted ? "done" : "todo" },
  ];
}

export function WaybillsTable({
  data,
  filterNode,
  headerAction,
  serverPagination,
}: {
  data: WaybillRow[];
  filterNode?: React.ReactNode;
  headerAction?: React.ReactNode;
  serverPagination?: any;
  isLoading?: boolean;
}) {
  const columns: ColumnDef<WaybillRow>[] = [
    {
      accessorKey: "number",
      header: "Waybill / Stations",
      cell: ({ row }) => {
        const w = row.original;
        const stationNames = w.stations?.map((s) => s.name).join(", ") || "No stations";
        const plate = (w.isOneTime ? w.oneTimeTruckPlate || w.truckPlate : w.truckPlate)?.replace(
          /^N\/A$/,
          ""
        );
        const driver = (
          w.isOneTime ? w.oneTimeDriverName || w.driverName : w.driverName
        )?.replace(/^Unknown Driver$/, "");
        const subtitle = [stationNames, plate, driver].filter(Boolean).join(" • ");

        return (
          <ProEntityCell
            title={w.number}
            subtitle={subtitle}
            leading={
              <Image
                src="/assets/icons/gas-truck.png"
                alt="Waybill"
                width={36}
                height={36}
                className="size-full object-contain p-1.5"
              />
            }
            badge={
              w.productType ? (
                <ProStatusBadge
                  label={w.productType}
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
      id: "progress",
      header: "Progress",
      cell: ({ row }) => <ProStepProgress steps={waybillStepsFor(row.original.status)} />,
    },
    {
      accessorKey: "litersLoaded",
      header: "Loaded",
      cell: ({ row }) => (
        <ProMetricCell value={`${Number(row.original.litersLoaded).toLocaleString()} L`} />
      ),
    },
    {
      accessorKey: "litersReceived",
      header: "Received",
      cell: ({ row }) => {
        const w = row.original;
        if (w.litersReceived == null) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        const variance = Number(w.litersReceived) - Number(w.litersLoaded);
        const tone: ProBadgeTone =
          variance < 0 ? "danger" : variance > 0 ? "warning" : "success";
        const tooltipText =
          variance < 0
            ? `Shortage of ${Math.abs(variance).toLocaleString()} L`
            : variance > 0
              ? `Addition of ${variance.toLocaleString()} L`
              : "Exact match";

        return (
          <Tooltip>
            <TooltipTrigger asChild>
              <div
                className="flex flex-col items-start gap-1 w-fit cursor-help"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
              >
                <span className="font-mono text-sm font-semibold tabular-nums text-foreground">
                  {Number(w.litersReceived).toLocaleString()} L
                </span>
                <ProStatusBadge
                  label={`${variance > 0 ? "+" : ""}${variance.toLocaleString()} L`}
                  tone={tone}
                  icon={
                    <HugeiconsIcon
                      icon={variance === 0 ? CheckmarkCircle02Icon : AlertCircleIcon}
                      size={11}
                      strokeWidth={2}
                    />
                  }
                  className="px-1.5 py-0 text-[10px]"
                />
              </div>
            </TooltipTrigger>
            <TooltipContent>
              <p className="text-xs">{tooltipText}</p>
            </TooltipContent>
          </Tooltip>
        );
      },
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => {
        const meta = WAYBILL_STATUS_META[row.original.status] ?? {
          label: row.original.status,
          tone: "neutral" as ProBadgeTone,
          icon: TruckDeliveryIcon,
        };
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
      accessorKey: "dispatchedAt",
      header: "Dispatched",
      cell: ({ row }) => {
        const date = new Date(row.original.dispatchedAt);
        return (
          <ProDateCell
            date={date.toLocaleDateString("en-GB", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })}
            relative={formatDistanceToNow(date, { addSuffix: true })}
          />
        );
      },
    },
  ];

  const loadedVolume = data.reduce((sum, w) => sum + Number(w.litersLoaded || 0), 0);

  return (
    <TooltipProvider delayDuration={200}>
      <ProLedgerTable
        title="Waybills Ledger"
        columns={columns}
        data={data}
        filterColumnId="number"
        searchPlaceholder="Search by waybill number…"
        rowHref={(row) => `/admin/station/waybills/${row.id}`}
        filterNode={filterNode}
        headerActions={headerAction}
        serverPagination={serverPagination}
        summaryRight={
          <span className="text-[11px]">
            Page loaded{" "}
            <span className="font-mono font-semibold text-foreground tabular-nums">
              {loadedVolume.toLocaleString()} L
            </span>
          </span>
        }
      />
    </TooltipProvider>
  );
}
