"use client";

import * as React from "react";
import {
  type ColumnDef,
  type ColumnFiltersState,
  type SortingState,
  type VisibilityState,
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Search,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface ProLedgerServerPagination {
  page: number;
  pageSize: number;
  totalCount: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
}

export interface ProLedgerTableProps<TData, TValue> {
  columns: ColumnDef<TData, TValue>[];
  data: TData[];
  title: string;
  countLabel?: string;
  searchPlaceholder?: string;
  filterColumnId?: string;
  filterNode?: React.ReactNode;
  headerActions?: React.ReactNode;
  summaryLeft?: React.ReactNode;
  summaryRight?: React.ReactNode;
  rowHref?: (row: TData) => string | null;
  empty?: string;
  enableRowSelection?: boolean;
  serverPagination?: ProLedgerServerPagination;
  maxHeightClassName?: string;
  className?: string;
}

export function ProLedgerTable<TData, TValue>({
  columns,
  data,
  title,
  countLabel,
  searchPlaceholder = "Search…",
  filterColumnId,
  filterNode,
  headerActions,
  summaryLeft,
  summaryRight,
  rowHref,
  empty = "No records found.",
  enableRowSelection = false,
  serverPagination,
  maxHeightClassName = "max-h-[640px]",
  className,
}: ProLedgerTableProps<TData, TValue>) {
  const router = useRouter();
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>({});
  const [rowSelection, setRowSelection] = React.useState({});

  const mergedColumns = React.useMemo<ColumnDef<TData, TValue>[]>(() => {
    if (!enableRowSelection) return columns;
    const selectCol: ColumnDef<TData, TValue> = {
      id: "__select__",
      enableSorting: false,
      enableHiding: false,
      header: ({ table }) => (
        <Checkbox
          checked={
            table.getIsAllPageRowsSelected() ||
            (table.getIsSomePageRowsSelected() && "indeterminate")
          }
          onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
          aria-label="Select all"
        />
      ),
      cell: ({ row }) => (
        <div onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(!!value)}
            aria-label="Select row"
          />
        </div>
      ),
    };
    return [selectCol, ...columns];
  }, [columns, enableRowSelection]);

  const table = useReactTable({
    data,
    columns: mergedColumns,
    state: { sorting, columnFilters, columnVisibility, rowSelection },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    ...(serverPagination ? {} : { getPaginationRowModel: getPaginationRowModel() }),
  });

  const searchCol = filterColumnId ? table.getColumn(filterColumnId) : undefined;
  const searchValue = (searchCol?.getFilterValue() as string) ?? "";
  const totalCount = serverPagination?.totalCount ?? data.length;
  const loadedCount = table.getRowModel().rows.length;
  const selectedCount = table.getFilteredSelectedRowModel().rows.length;
  const hideableColumns = table.getAllColumns().filter((c) => c.getCanHide());

  return (
    <div
      className={cn(
        "flex flex-col overflow-hidden rounded-xl border border-border/70 bg-card text-card-foreground shadow-xs",
        className
      )}
    >
      {/* Top Toolbar (ReUI Ledger style) */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/70 px-4 py-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <h2 className="truncate text-sm font-semibold text-foreground">{title}</h2>
          <span className="inline-flex shrink-0 items-center rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
            {countLabel ?? `${loadedCount} of ${totalCount.toLocaleString()} loaded`}
          </span>
          {selectedCount > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary tabular-nums">
              {selectedCount} selected
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {searchCol && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={searchValue}
                onChange={(e) => searchCol.setFilterValue(e.target.value)}
                placeholder={searchPlaceholder}
                className="h-8 w-44 sm:w-56 rounded-[10px] border border-border/70 bg-background pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
          )}

          {filterNode}

          {hideableColumns.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 rounded-[10px] border-border/70 px-2.5 text-xs font-medium"
                >
                  <Columns3 className="size-3.5 text-muted-foreground" />
                  View
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuLabel className="text-xs">Toggle columns</DropdownMenuLabel>
                <DropdownMenuSeparator />
                {hideableColumns.map((col) => (
                  <DropdownMenuCheckboxItem
                    key={col.id}
                    className="capitalize text-xs"
                    checked={col.getIsVisible()}
                    onCheckedChange={(value) => col.toggleVisibility(!!value)}
                  >
                    {typeof col.columnDef.header === "string"
                      ? col.columnDef.header
                      : col.id}
                  </DropdownMenuCheckboxItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {headerActions}
        </div>
      </div>

      {/* Table Scroll Region */}
      <div className={cn("overflow-auto", maxHeightClassName)}>
        <table className="w-full caption-bottom text-sm border-collapse">
          <thead className="sticky top-0 z-10 bg-background/90 backdrop-blur-xs border-b border-border/70">
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header, idx) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  return (
                    <th
                      key={header.id}
                      className={cn(
                        "h-9 whitespace-nowrap px-3 text-left align-middle text-xs font-medium text-foreground/80",
                        idx === 0 && (enableRowSelection ? "w-10 ps-4 pr-2" : "ps-4")
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex h-6 items-center gap-1 rounded-[8px] px-1.5 -ml-1.5 text-xs font-medium text-foreground/80 transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === "asc" ? (
                            <ArrowUp className="size-3 text-foreground" />
                          ) : sorted === "desc" ? (
                            <ArrowDown className="size-3 text-foreground" />
                          ) : (
                            <ArrowUpDown className="size-3 text-muted-foreground/60" />
                          )}
                        </button>
                      ) : (
                        flexRender(header.column.columnDef.header, header.getContext())
                      )}
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>

          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td
                  colSpan={mergedColumns.length}
                  className="h-28 text-center text-sm text-muted-foreground"
                >
                  {empty}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => {
                const href = rowHref?.(row.original);
                return (
                  <tr
                    key={row.id}
                    data-state={row.getIsSelected() ? "selected" : undefined}
                    onClick={href ? () => router.push(href) : undefined}
                    className={cn(
                      "border-b border-border/60 last:border-b-0 transition-colors hover:bg-muted/40 data-[state=selected]:bg-primary/5",
                      href && "cursor-pointer"
                    )}
                  >
                    {row.getVisibleCells().map((cell, idx) => (
                      <td
                        key={cell.id}
                        className={cn(
                          "px-3 py-2.5 align-middle text-left",
                          idx === 0 && (enableRowSelection ? "w-10 ps-4 pr-2" : "ps-4")
                        )}
                      >
                        {flexRender(cell.column.columnDef.cell, cell.getContext())}
                      </td>
                    ))}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Summary & Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 bg-muted/20 px-4 py-2.5 text-xs text-muted-foreground">
        <div className="flex items-center gap-2">
          {summaryLeft ?? (
            <span>
              Showing <span className="font-semibold text-foreground tabular-nums">{loadedCount}</span> of{" "}
              <span className="font-semibold text-foreground tabular-nums">{totalCount.toLocaleString()}</span> records
            </span>
          )}
        </div>

        <div className="flex items-center gap-3">
          {summaryRight}
          {serverPagination && serverPagination.totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <span className="tabular-nums text-[11px] mr-1">
                Page {serverPagination.page} of {serverPagination.totalPages}
              </span>
              <Button
                variant="outline"
                size="icon-xs"
                className="rounded-lg border-border/70"
                disabled={!serverPagination.hasPreviousPage}
                onClick={() => serverPagination.onPageChange(serverPagination.page - 1)}
              >
                <ChevronLeft className="size-3.5" />
                <span className="sr-only">Previous page</span>
              </Button>
              <Button
                variant="outline"
                size="icon-xs"
                className="rounded-lg border-border/70"
                disabled={!serverPagination.hasNextPage}
                onClick={() => serverPagination.onPageChange(serverPagination.page + 1)}
              >
                <ChevronRight className="size-3.5" />
                <span className="sr-only">Next page</span>
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
