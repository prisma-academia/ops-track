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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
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
  title?: string;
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
    <div className={cn("flex flex-col gap-3", className)}>
      {/* Top Toolbar (DataTable Advanced 09 style) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {searchCol && (
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={searchValue}
                onChange={(e) => searchCol.setFilterValue(e.target.value)}
                placeholder={searchPlaceholder}
                className="h-9 w-56 sm:w-64 rounded-xl border border-border/70 bg-card pl-9 pr-3 text-sm text-foreground shadow-xs placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring/40"
              />
            </div>
          )}
          {title && (
            <span className="hidden items-center rounded-full bg-muted px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums md:inline-flex">
              {countLabel ?? `${loadedCount} of ${totalCount.toLocaleString()}`}
            </span>
          )}
          {selectedCount > 0 && (
            <span className="inline-flex shrink-0 items-center rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-semibold text-primary tabular-nums">
              {selectedCount} selected
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {hideableColumns.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  className="h-9 gap-1.5 rounded-xl border-border/70 bg-card px-3 text-xs font-medium shadow-xs"
                >
                  <Columns3 className="size-3.5 text-muted-foreground" />
                  Customize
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
          {filterNode ? <div key="filter-node">{filterNode}</div> : null}
          {headerActions ? <div key="header-actions">{headerActions}</div> : null}
        </div>
      </div>

      {/* Card-Row Table (DataTable Advanced 09 style) */}
      <div className="overflow-x-auto pb-1">
        <table className="w-full min-w-[760px] border-separate border-spacing-y-2.5 text-sm">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr key={headerGroup.id}>
                {headerGroup.headers.map((header, idx, arr) => {
                  const canSort = header.column.getCanSort();
                  const sorted = header.column.getIsSorted();
                  const isFirst = idx === 0;
                  const isLast = idx === arr.length - 1;
                  return (
                    <th
                      key={header.id}
                      className={cn(
                        "h-10 whitespace-nowrap bg-muted/50 px-3 text-left align-middle text-xs font-medium text-muted-foreground border-y border-border/60",
                        isFirst && (enableRowSelection ? "w-10 rounded-l-xl border-l ps-4 pr-2" : "rounded-l-xl border-l ps-4"),
                        isLast && "rounded-r-xl border-r pe-4"
                      )}
                    >
                      {header.isPlaceholder ? null : canSort ? (
                        <button
                          type="button"
                          onClick={header.column.getToggleSortingHandler()}
                          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 -ml-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {sorted === "asc" ? (
                            <ArrowUp className="size-3 text-foreground" />
                          ) : sorted === "desc" ? (
                            <ArrowDown className="size-3 text-foreground" />
                          ) : (
                            <ArrowUpDown className="size-3 text-muted-foreground/50" />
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
                  className="h-28 rounded-xl border border-border/70 bg-card text-center text-sm text-muted-foreground"
                >
                  {empty}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => {
                const href = rowHref?.(row.original);
                const cells = row.getVisibleCells();
                return (
                  <tr
                    key={row.id}
                    data-state={row.getIsSelected() ? "selected" : undefined}
                    onClick={href ? () => router.push(href) : undefined}
                    className={cn(
                      "group rounded-xl transition-colors",
                      href && "cursor-pointer"
                    )}
                  >
                    {cells.map((cell, idx) => {
                      const isFirst = idx === 0;
                      const isLast = idx === cells.length - 1;
                      return (
                        <td
                          key={cell.id}
                          className={cn(
                            "bg-card px-3 py-3 align-middle text-left border-y border-border/70 transition-colors group-hover:bg-muted/40 group-data-[state=selected]:bg-primary/5",
                            isFirst && (enableRowSelection ? "w-10 rounded-l-xl border-l ps-4 pr-2" : "rounded-l-xl border-l ps-4"),
                            isLast && "rounded-r-xl border-r pe-4"
                          )}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      );
                    })}
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Summary & Pagination Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border/70 bg-card px-4 py-2.5 text-xs text-muted-foreground shadow-xs">
        <div className="flex flex-wrap items-center gap-3">
          {summaryLeft ?? (
            <span>
              Showing <span className="font-semibold text-foreground tabular-nums">{loadedCount}</span> of{" "}
              <span className="font-semibold text-foreground tabular-nums">{totalCount.toLocaleString()}</span> records
            </span>
          )}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px]">Rows per page</span>
            <Select
              value={String(
                serverPagination ? serverPagination.pageSize : table.getState().pagination.pageSize
              )}
              onValueChange={(value) => {
                const nextSize = Number(value);
                if (serverPagination?.onPageSizeChange) {
                  serverPagination.onPageSizeChange(nextSize);
                } else {
                  table.setPageSize(nextSize);
                }
              }}
            >
              <SelectTrigger className="h-7 w-[68px] rounded-lg border-border/70 bg-background px-2 text-xs tabular-nums">
                <SelectValue />
              </SelectTrigger>
              <SelectContent side="top" align="start">
                {[10, 25, 50, 100].map((size) => (
                  <SelectItem key={size} value={String(size)} className="text-xs tabular-nums">
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
