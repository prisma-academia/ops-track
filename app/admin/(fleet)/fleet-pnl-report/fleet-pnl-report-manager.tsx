"use client";

import * as React from "react";
import { type DateRange } from "react-day-picker";
import { format } from "date-fns";
import { usePathname, useRouter } from "next/navigation";
import { Filter } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  SheetDescription,
  SheetFooter,
} from "@/components/ui/sheet";
import {
  DataTable,
  DataTableFilterControls,
  TableInsightCards,
  buildPctStats,
  type DataTableFilterField,
} from "@/components/tables";
import { cn, formatHumanReadableDateOnly } from "@/lib/utils";
import type { FilterFn } from "@tanstack/react-table";

import {
  fmtMoney,
  fmtSignedMoney,
  getFleetPnlColumns,
  PRODUCT_LABELS,
  type FleetPnlTableRow,
} from "./fleet-pnl-columns";

interface Truck {
  id: string;
  plateNumber: string;
}

function matchesDateRange(iso: string, range: DateRange | undefined) {
  const created = new Date(iso);
  if (Number.isNaN(created.getTime())) return false;
  if (range?.from) {
    const start = new Date(range.from);
    start.setHours(0, 0, 0, 0);
    if (created < start) return false;
  }
  if (range?.to) {
    const end = new Date(range.to);
    end.setHours(23, 59, 59, 999);
    if (created > end) return false;
  }
  return true;
}

const globalFilterFn: FilterFn<FleetPnlTableRow> = (row, _columnId, filterValue) => {
  const search = String(filterValue ?? "").trim().toLowerCase();
  if (!search) return true;
  const record = row.original;
  return [
    record.orderReference,
    record.depot,
    record.productType,
    PRODUCT_LABELS[record.productType],
    record.truckLabels.join(" "),
  ]
    .join(" ")
    .toLowerCase()
    .includes(search);
};

function FleetPnlFilterSheet({
  isOpen,
  onOpenChange,
  trucks,
  draftSelectedTruckIds,
  setDraftSelectedTruckIds,
  onApply,
  onClear,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  trucks: Truck[];
  draftSelectedTruckIds: string[];
  setDraftSelectedTruckIds: React.Dispatch<React.SetStateAction<string[]>>;
  onApply: () => void;
  onClear: () => void;
}) {
  return (
    <Sheet open={isOpen} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <Button variant="outline" className="gap-2 h-9">
          <Filter className="h-4 w-4" />
          Filter
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="flex w-[400px] flex-col sm:w-[540px]">
        <SheetHeader>
          <SheetTitle>Filter Records</SheetTitle>
          <SheetDescription>Apply filters to narrow down results.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-6">
          <div className="space-y-1 w-full">
            <Label className=" text-muted-foreground">Truck(s)</Label>
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="outline"
                  className={cn(
                    "w-full justify-start text-left font-normal",
                    draftSelectedTruckIds.length === 0 && "text-muted-foreground"
                  )}
                >
                  {draftSelectedTruckIds.length === 0
                    ? "All Trucks"
                    : `${draftSelectedTruckIds.length} truck(s) selected`}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-56 p-2" align="start">
                <div className="space-y-2">
                  <div className="flex items-center space-x-2 p-1">
                    <Checkbox
                      id="truck-all"
                      checked={draftSelectedTruckIds.length === 0}
                      onCheckedChange={(checked) => {
                        if (checked) setDraftSelectedTruckIds([]);
                      }}
                    />
                    <label htmlFor="truck-all" className="text-sm font-medium leading-none cursor-pointer">
                      All Trucks
                    </label>
                  </div>
                  {trucks.map((t) => (
                    <div key={t.id} className="flex items-center space-x-2 p-1">
                      <Checkbox
                        id={`truck-${t.id}`}
                        checked={draftSelectedTruckIds.includes(t.id)}
                        onCheckedChange={(checked) => {
                          if (checked) {
                            setDraftSelectedTruckIds([...draftSelectedTruckIds, t.id]);
                          } else {
                            setDraftSelectedTruckIds(
                              draftSelectedTruckIds.filter((id) => id !== t.id)
                            );
                          }
                        }}
                      />
                      <label htmlFor={`truck-${t.id}`} className="text-sm font-medium leading-none cursor-pointer">
                        {t.plateNumber}
                      </label>
                    </div>
                  ))}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="border-t pt-4">
            <DataTableFilterControls />
          </div>
        </div>
        <SheetFooter className="border-t pt-4">
          <Button variant="outline" onClick={onClear} className="w-full">
            Reset Filters
          </Button>
          <Button onClick={onApply} className="w-full">
            Apply Filters
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** "YYYY-MM-DD" → local Date at midnight (for the date picker). */
function dayToLocal(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function FleetPnlReportManager({
  initialOrders,
  trucks,
  range,
  limited,
}: {
  initialOrders: FleetPnlTableRow[];
  trucks: Truck[];
  /** Order-creation days loaded by the server (PERF-001); a new date range reloads. */
  range: { from: string; to: string };
  limited: { kind: "rows"; cap: number } | { kind: "span" } | null;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [isOpen, setIsOpen] = React.useState(false);
  const [draftSelectedTruckIds, setDraftSelectedTruckIds] = React.useState<string[]>([]);
  const [dateRange, setDateRangeState] = React.useState<DateRange | undefined>({
    from: dayToLocal(range.from),
    to: dayToLocal(range.to),
  });

  // A complete range outside what the server loaded asks it for that range;
  // clearing the dates returns to the default window.
  const setDateRange = React.useCallback(
    (next: DateRange | undefined) => {
      setDateRangeState(next);
      if (!next?.from && !next?.to) {
        router.push(pathname);
        return;
      }
      if (next?.from && next?.to) {
        const from = format(next.from, "yyyy-MM-dd");
        const to = format(next.to, "yyyy-MM-dd");
        if (from !== range.from || to !== range.to) router.push(`${pathname}?from=${from}&to=${to}`);
      }
    },
    [router, pathname, range.from, range.to],
  );
  const [selectedTruckIds, setSelectedTruckIds] = React.useState<string[]>([]);

  const [filtersResetKey, setFiltersResetKey] = React.useState(0);

  const applyFilters = React.useCallback(() => {
    setSelectedTruckIds(draftSelectedTruckIds);
    setIsOpen(false);
  }, [draftSelectedTruckIds]);

  const clearFilters = React.useCallback(() => {
    setDraftSelectedTruckIds([]);
    setDateRange(undefined);
    setSelectedTruckIds([]);
    setIsOpen(false);
    setFiltersResetKey((key) => key + 1);
  }, [setDateRange]);

  // Opening the sheet starts the draft from the applied trucks.
  const onFilterSheetOpenChange = React.useCallback(
    (open: boolean) => {
      if (open) setDraftSelectedTruckIds(selectedTruckIds);
      setIsOpen(open);
    },
    [selectedTruckIds],
  );

  const filteredRows = React.useMemo(() => {
    return initialOrders.filter((row) => {
      if (
        selectedTruckIds.length > 0 &&
        !row.truckIds.some((id) => selectedTruckIds.includes(id))
      ) {
        return false;
      }
      return matchesDateRange(row.orderDate, dateRange);
    });
  }, [initialOrders, selectedTruckIds, dateRange]);

  const [visibleRows, setVisibleRows] = React.useState<FleetPnlTableRow[]>(filteredRows);

  const metrics = React.useMemo(() => {
    let totalCost = 0;
    let salesRevenue = 0;
    let salesCollected = 0;
    let debtRemaining = 0;
    let profitAndLoss = 0;

    visibleRows.forEach((r) => {
      totalCost += r.totalCost;
      salesRevenue += r.amountSoldRev;
      salesCollected += r.amountPaid;
      debtRemaining += r.debtRemaining;
      profitAndLoss += r.pnl;
    });

    return {
      totalCost,
      salesRevenue,
      salesCollected,
      debtRemaining,
      profitAndLoss,
    };
  }, [visibleRows]);

  const insightStats = React.useMemo(
    () =>
      buildPctStats([
        {
          key: "totalCost",
          label: "Total Cost",
          value: metrics.totalCost,
          color: "#64748b",
          format: (n) => fmtMoney(n),
        },
        {
          key: "salesRevenue",
          label: "Sales Revenue",
          value: metrics.salesRevenue,
          color: "#6366f1",
          format: (n) => fmtMoney(n),
        },
        {
          key: "salesCollected",
          label: "Sales Collected",
          value: metrics.salesCollected,
          color: "#10b981",
          format: (n) => fmtMoney(n),
        },
        {
          key: "debtRemaining",
          label: "Debt Remaining",
          value: metrics.debtRemaining,
          color: "#d97706",
          format: (n) => fmtMoney(n),
        },
        {
          key: "profitAndLoss",
          label: "Profit and Loss",
          value: metrics.profitAndLoss,
          color: metrics.profitAndLoss >= 0 ? "#059669" : "#e11d48",
          format: (n) => fmtSignedMoney(n),
        },
      ]),
    [metrics]
  );

  const columns = React.useMemo(() => getFleetPnlColumns(), []);

  const filterFields = React.useMemo<DataTableFilterField<FleetPnlTableRow>[]>(() => {
    const orders = Array.from(new Set(initialOrders.map((order) => order.orderReference))).sort((a, b) =>
      a.localeCompare(b)
    );
    const products = Array.from(new Set(initialOrders.map((order) => order.productType))).sort((a, b) =>
      a.localeCompare(b)
    );
    const depots = Array.from(new Set(initialOrders.map((order) => order.depot))).sort((a, b) =>
      a.localeCompare(b)
    );

    return [
      {
        id: "orderReference",
        label: "Order",
        options: orders.map((order) => ({ label: order, value: order })),
      },
      {
        id: "productType",
        label: "Product",
        options: products.map((product) => ({
          label: PRODUCT_LABELS[product] ?? product,
          value: product,
        })),
      },
      {
        id: "depot",
        label: "Depot",
        options: depots.map((depot) => ({ label: depot, value: depot })),
      },
    ];
  }, [initialOrders]);

  const hasExternalFilters =
    selectedTruckIds.length > 0 || Boolean(dateRange?.from || dateRange?.to);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl text-foreground">Profit & Loss</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Order-level revenue, costs, profit/loss, and outstanding debt across fleet operations.
        </p>
      </div>

      <p className="text-sm text-muted-foreground">
        Orders created {formatHumanReadableDateOnly(range.from)} – {formatHumanReadableDateOnly(range.to)}. Pick other dates in the table toolbar.
      </p>
      {limited ? (
        <p role="status" className="rounded-lg border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          {limited.kind === "rows"
            ? `Only the latest ${limited.cap.toLocaleString()} orders in this period are shown. Choose a shorter date range to see all of them.`
            : "Date ranges are limited to one year at a time. The start date was moved forward."}
        </p>
      ) : null}

      <TableInsightCards stats={insightStats} />

      <DataTable
        columns={columns}
        data={filteredRows}
        tableId="fleet-pnl-report-v3"
        pageSize={100}
        filterFields={filterFields}
        searchPlaceholder="Search order, depot, product, truck..."
        globalFilterFn={globalFilterFn}
        dateRange={dateRange}
        onDateRangeChange={setDateRange}
        hasExternalFilters={hasExternalFilters}
        onFiltersReset={clearFilters}
        onFilteredRowsChange={setVisibleRows}
        filtersResetKey={filtersResetKey}
        toolbarActions={
          <FleetPnlFilterSheet
            isOpen={isOpen}
            onOpenChange={onFilterSheetOpenChange}
            trucks={trucks}
            draftSelectedTruckIds={draftSelectedTruckIds}
            setDraftSelectedTruckIds={setDraftSelectedTruckIds}
            onApply={applyFilters}
            onClear={clearFilters}
          />
        }
        rowHref={(row) => `/admin/fleet/fleet-pnl-report/${row.id}`}
        emptyMessage="No orders found for the selected filters."
      />
    </div>
  );
}
