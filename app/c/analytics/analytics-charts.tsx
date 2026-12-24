"use client";

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFigure } from "@/components/ds";
import { formatLitres, formatMoney } from "@/lib/format";
import type { Breakdown, DayPoint } from "@/lib/client-portal/analytics";

const shortDay = (d: string) => {
  const [, m, day] = d.split("-");
  return `${Number(day)}/${Number(m)}`;
};

/** COM-004 (richer charts): litres per day over the window, with the table behind it (ChartFigure, UX-002). */
export function DailyLitresChart({ days }: { days: DayPoint[] }) {
  const total = days.reduce((s, d) => s + d.liters, 0);
  const busiest = days.reduce<DayPoint | null>((b, d) => (!b || d.liters > b.liters ? d : b), null);
  const rows = days.map((d) => ({ ...d, label: shortDay(d.date) }));
  return (
    <ChartFigure
      title={`Litres per day, last ${days.length} days`}
      summary={total > 0 && busiest ? `${formatLitres(total)} in all; the busiest day was ${busiest.date} with ${formatLitres(busiest.liters)}.` : "No fuel in this period."}
      columns={[
        { key: "date", header: "Day" },
        { key: "fills", header: "Fills", align: "right" },
        { key: "liters", header: "Litres", align: "right", format: (r) => formatLitres(r.liters) },
        { key: "amount", header: "Spend", align: "right", format: (r) => formatMoney(r.amount) },
      ]}
      rows={rows}
    >
      <div className="h-56 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} className="stroke-border" />
            <XAxis dataKey="label" tick={{ fontSize: 11 }} interval="preserveStartEnd" tickLine={false} />
            <YAxis tick={{ fontSize: 11 }} width={48} tickLine={false} axisLine={false} />
            <Tooltip formatter={(v) => formatLitres(Number(v))} labelFormatter={(_, p) => String(p?.[0]?.payload?.date ?? "")} />
            <Bar dataKey="liters" name="Litres" fill="var(--color-primary, currentColor)" radius={[3, 3, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </ChartFigure>
  );
}

/** COM-004: where the money went (station or product), as share bars with the table behind them. */
export function BreakdownChart({ title, keyHeader, rows }: { title: string; keyHeader: string; rows: Breakdown[] }) {
  const top = rows[0];
  return (
    <ChartFigure
      title={title}
      summary={top ? `${top.key} takes ${top.share}% of the litres (${formatMoney(top.amount)}).` : "No fuel in this period."}
      columns={[
        { key: "key", header: keyHeader },
        { key: "fills", header: "Fills", align: "right" },
        { key: "liters", header: "Litres", align: "right", format: (r) => formatLitres(r.liters) },
        { key: "amount", header: "Spend", align: "right", format: (r) => formatMoney(r.amount) },
        { key: "share", header: "Share", align: "right", format: (r) => `${r.share}%` },
      ]}
      rows={rows}
    >
      <ul className="space-y-2">
        {rows.length === 0 ? <li className="text-sm text-muted-foreground">No fuel in this period.</li> : null}
        {rows.map((r) => (
          <li key={r.key} className="space-y-1">
            <div className="flex justify-between gap-2 text-sm">
              <span className="truncate font-medium">{r.key}</span>
              <span className="tabular-nums text-muted-foreground">{formatLitres(r.liters)} · {formatMoney(r.amount)}</span>
            </div>
            <div className="h-2 overflow-hidden rounded bg-muted">
              <div className="h-full bg-primary" style={{ width: `${Math.max(2, r.share)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </ChartFigure>
  );
}
