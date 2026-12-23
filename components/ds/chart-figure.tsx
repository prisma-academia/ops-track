"use client";

import * as React from "react";
import { Table2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * UX-002 accessible chart wrapper (11 §5.2, A11Y): any chart (Recharts or
 * other) inside a <figure> with a title and a one-line summary, plus the same
 * figures as a real table. Screen readers get the table, and anyone can switch
 * to it with "Show as table". The chart itself is hidden from assistive
 * technology, because an SVG of paths reads as noise.
 *
 *   <ChartFigure title="Sales by day" summary="Sales rose 12% over the week."
 *     columns={[{ key: "day", header: "Day" }, { key: "litres", header: "Litres", align: "right" }]}
 *     rows={data}>
 *     <ResponsiveContainer>…</ResponsiveContainer>
 *   </ChartFigure>
 */
export type ChartColumn<T> = { key: string; header: string; align?: "left" | "right"; format?: (row: T) => React.ReactNode };

export function ChartFigure<T extends Record<string, unknown>>({
  title,
  summary,
  columns,
  rows,
  children,
  className,
  headingLevel = 3,
}: {
  title: string;
  /** One sentence on what the chart shows (the trend, not every number). */
  summary?: React.ReactNode;
  columns: ChartColumn<T>[];
  rows: T[];
  children: React.ReactNode;
  className?: string;
  headingLevel?: 2 | 3 | 4;
}) {
  const [asTable, setAsTable] = React.useState(false);
  const titleId = React.useId();
  const summaryId = React.useId();
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const cell = (row: T, c: ChartColumn<T>) => (c.format ? c.format(row) : String(row[c.key] ?? ""));

  const table = (visible: boolean) => (
    <table className={cn(visible ? "w-full text-sm" : "sr-only")}>
      <caption className="sr-only">{title}</caption>
      <thead className={visible ? "text-xs text-muted-foreground" : undefined}>
        <tr>
          {columns.map((c) => (
            <th key={c.key} scope="col" className={cn(visible && "py-1 pr-3 font-medium", c.align === "right" ? "text-right" : "text-left")}>
              {c.header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className={visible ? "border-t" : undefined}>
            {columns.map((c, j) =>
              j === 0 ? (
                <th key={c.key} scope="row" className={cn(visible && "py-1 pr-3 font-normal", "text-left")}>
                  {cell(row, c)}
                </th>
              ) : (
                <td key={c.key} className={cn(visible && "py-1 pr-3 tabular-nums", c.align === "right" ? "text-right" : "text-left")}>
                  {cell(row, c)}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <figure aria-labelledby={titleId} aria-describedby={summary ? summaryId : undefined} className={cn("space-y-2", className)}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <Heading id={titleId} className="text-sm font-medium">
            {title}
          </Heading>
          {summary ? (
            <p id={summaryId} className="text-xs text-muted-foreground">
              {summary}
            </p>
          ) : null}
        </div>
        <Button type="button" variant="ghost" size="sm" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          <Table2 className="size-4" aria-hidden="true" />
          {asTable ? "Show as chart" : "Show as table"}
        </Button>
      </div>
      {asTable ? (
        <div className="overflow-x-auto">{table(true)}</div>
      ) : (
        <>
          <div aria-hidden="true">{children}</div>
          {table(false)}
        </>
      )}
    </figure>
  );
}
