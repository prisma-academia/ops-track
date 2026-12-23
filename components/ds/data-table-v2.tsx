"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { ariaSort, nextSort, PAGE_SIZES, tableQuery, type TableState } from "@/lib/ui/table-state";
import { EmptyState } from "./state-panels";

/**
 * UX-002 DataTable v2 (11 §5.2). The server owns the data: paging, sorting
 * and search live in the URL (lib/ui/table-state.ts), the page reads them and
 * passes one page of rows. What it fixes over the legacy table:
 *  - rows open through a real link in the first cell (middle-click, new tab,
 *    screen readers), stretched over the row for pointer users (A11Y A1)
 *  - sortable headers are buttons with `aria-sort` (A3)
 *  - the search box has a label (A4)
 *  - sticky header inside its own scroll area
 *  - "Export CSV" downloads the **full** result with the same search, filters
 *    and sort, not just the page on screen
 */
export type DataTableV2Column<T> = {
  key: string;
  header: string;
  cell: (row: T) => React.ReactNode;
  /** Set when the server can sort by this column (must be in the page's `sortable` list). */
  sortable?: boolean;
  align?: "left" | "right";
  /** Visually hidden header (e.g. an actions column); still read out. */
  hideHeader?: boolean;
  className?: string;
};

export type DataTableV2Props<T> = {
  /** What the table lists, for the caption and the search label ("Trucks"). */
  label: string;
  columns: DataTableV2Column<T>[];
  rows: T[];
  rowKey: (row: T) => string;
  /** Where a row opens. The first column's content becomes the link. */
  rowHref?: (row: T) => string;
  total: number;
  state: TableState;
  searchPlaceholder?: string;
  /** Route that streams the full result as CSV; the current query string is appended. */
  exportHref?: string;
  /** Filters and buttons shown beside the search box. */
  toolbar?: React.ReactNode;
  empty?: React.ReactNode;
  className?: string;
};

export function DataTableV2<T>({
  label,
  columns,
  rows,
  rowKey,
  rowHref,
  total,
  state,
  searchPlaceholder,
  exportHref,
  toolbar,
  empty,
  className,
}: DataTableV2Props<T>) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const [q, setQ] = React.useState(state.q);
  const searchId = React.useId();

  // Back/forward or a link changed the search: show it in the box.
  const [shownQ, setShownQ] = React.useState(state.q);
  if (shownQ !== state.q) {
    setShownQ(state.q);
    setQ(state.q);
  }

  const go = React.useCallback(
    (patch: Partial<TableState>) => {
      const query = tableQuery(params, patch);
      startTransition(() => router.push(`${pathname}${query}`, { scroll: false }));
    },
    [params, pathname, router],
  );

  // Search as you type, after a pause; Enter searches at once.
  React.useEffect(() => {
    if (q.trim() === state.q) return;
    const t = setTimeout(() => go({ q }), 400);
    return () => clearTimeout(t);
  }, [q, state.q, go]);

  const pages = Math.max(1, Math.ceil(total / state.pageSize));
  const from = total === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
  const to = Math.min(total, state.page * state.pageSize);
  const hrefFor = (page: number) => `${pathname}${tableQuery(params, { page })}`;
  const exportUrl = exportHref ? `${exportHref}${tableQuery(params, { page: 1 }).replace(/^\?$/, "")}` : null;

  return (
    <section aria-label={label} className={cn("space-y-3", className)}>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <form
          role="search"
          className="relative w-full sm:max-w-sm"
          onSubmit={(e) => {
            e.preventDefault();
            go({ q });
          }}
        >
          <label htmlFor={searchId} className="sr-only">
            Search {label.toLowerCase()}
          </label>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input
            id={searchId}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={searchPlaceholder ?? `Search ${label.toLowerCase()}…`}
            className="pl-9"
            autoComplete="off"
          />
        </form>
        <div className="flex flex-wrap items-center gap-2">
          {toolbar}
          {exportUrl ? (
            <Button variant="outline" size="sm" asChild>
              <a href={exportUrl} download>
                <Download className="size-4" aria-hidden="true" />
                Export CSV
              </a>
            </Button>
          ) : null}
        </div>
      </div>

      {rows.length === 0 ? (
        empty ?? <EmptyState title={state.q ? `No ${label.toLowerCase()} match "${state.q}"` : `No ${label.toLowerCase()} yet`} />
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded-xl border bg-card" aria-busy={pending}>
          <table className={cn("w-full caption-bottom text-sm transition-opacity", pending && "opacity-60")}>
            <caption className="sr-only">
              {label}, {from} to {to} of {total}
              {state.sort ? `, sorted by ${columns.find((c) => c.key === state.sort)?.header ?? state.sort} ${state.dir === "asc" ? "ascending" : "descending"}` : ""}
            </caption>
            <thead className="sticky top-0 z-20 bg-card shadow-[inset_0_-1px_0_var(--border)]">
              <tr>
                {columns.map((c) => (
                  <th
                    key={c.key}
                    scope="col"
                    aria-sort={c.sortable ? ariaSort(state, c.key) : undefined}
                    className={cn("h-11 px-3 text-left align-middle font-medium text-muted-foreground", c.align === "right" && "text-right", c.className)}
                  >
                    {c.hideHeader ? (
                      <span className="sr-only">{c.header}</span>
                    ) : c.sortable ? (
                      <button
                        type="button"
                        onClick={() => go(nextSort(state, c.key))}
                        className={cn(
                          "inline-flex min-h-9 items-center gap-1 rounded-md px-1 -mx-1 hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
                          state.sort === c.key && "text-foreground",
                        )}
                      >
                        {c.header}
                        {state.sort !== c.key ? (
                          <ArrowUpDown className="size-3.5 opacity-60" aria-hidden="true" />
                        ) : state.dir === "asc" ? (
                          <ArrowUp className="size-3.5" aria-hidden="true" />
                        ) : (
                          <ArrowDown className="size-3.5" aria-hidden="true" />
                        )}
                      </button>
                    ) : (
                      c.header
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const href = rowHref?.(row);
                return (
                  <tr key={rowKey(row)} className={cn("relative border-t transition-colors", href && "hover:bg-muted/50 focus-within:bg-muted/50")}>
                    {columns.map((c, i) => (
                      <td key={c.key} className={cn("px-3 py-2 align-middle", c.align === "right" && "text-right", c.className)}>
                        {href && i === 0 ? (
                          <Link href={href} className="rounded-sm after:absolute after:inset-0 after:content-[''] focus-visible:outline-2 focus-visible:outline-ring">
                            {c.cell(row)}
                          </Link>
                        ) : i > 0 && href ? (
                          // Later cells sit above the stretched link so their buttons stay clickable.
                          <div className="pointer-events-none relative z-10 [&_a]:pointer-events-auto [&_button]:pointer-events-auto [&_input]:pointer-events-auto [&_select]:pointer-events-auto">
                            {c.cell(row)}
                          </div>
                        ) : (
                          c.cell(row)
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <nav aria-label={`${label} pages`} className="flex flex-col gap-2 text-sm sm:flex-row sm:items-center sm:justify-between">
        <p className="text-muted-foreground" aria-live="polite">
          {total === 0 ? "No results" : `Showing ${from}–${to} of ${total.toLocaleString()}`}
        </p>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-muted-foreground">
            Rows per page
            <select
              value={state.pageSize}
              onChange={(e) => go({ pageSize: Number(e.target.value) })}
              className="h-9 rounded-md border bg-background px-2 text-foreground"
            >
              {PAGE_SIZES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <span className="text-muted-foreground">
            Page {Math.min(state.page, pages)} of {pages}
          </span>
          <div className="flex gap-1">
            <PageLink href={state.page > 1 ? hrefFor(state.page - 1) : null} label="Previous page">
              <ChevronLeft className="size-4" aria-hidden="true" />
            </PageLink>
            <PageLink href={state.page < pages ? hrefFor(state.page + 1) : null} label="Next page">
              <ChevronRight className="size-4" aria-hidden="true" />
            </PageLink>
          </div>
        </div>
      </nav>
    </section>
  );
}

function PageLink({ href, label, children }: { href: string | null; label: string; children: React.ReactNode }) {
  if (!href) {
    return (
      <Button variant="outline" size="icon" disabled aria-label={label}>
        {children}
      </Button>
    );
  }
  return (
    <Button variant="outline" size="icon" asChild>
      <Link href={href} aria-label={label} scroll={false}>
        {children}
      </Link>
    </Button>
  );
}
