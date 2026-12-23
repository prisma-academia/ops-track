"use client";

import { Fragment, useEffect, useState } from "react";
import { CircleAlert, Clock, RefreshCw } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

/**
 * INV-004 (US-5.5, AX-4): days of cover per tank and when and how much to
 * order. Each row explains its numbers (the basis), so a suggestion can be
 * checked before anyone acts on it.
 */

type Forecast = {
  tankId: string;
  tank: string;
  stationId: string;
  station: string;
  product: string;
  computedAt: string;
  sampleDays: number;
  avgDailyLitres: number;
  weekdayFactors: number[];
  currentLiters: number;
  capacity: number;
  daysOfCover: number | null;
  runOutAt: string | null;
  reorderLitres: number | null;
  orderBy: string | null;
  urgency: "HIGH" | "LOW" | "NONE" | "NO_DATA";
  basis: string;
};

const L = (n: number) => `${Math.round(n).toLocaleString("en-NG")} L`;
const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function Urgency({ f }: { f: Forecast }) {
  if (f.urgency === "HIGH") return <span className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-400"><CircleAlert className="size-4" aria-hidden />Order now</span>;
  if (f.urgency === "LOW") return <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"><Clock className="size-4" aria-hidden />Order by {f.orderBy ? date(f.orderBy) : "soon"}</span>;
  if (f.urgency === "NONE") return <span className="text-muted-foreground">Order by {f.orderBy ? date(f.orderBy) : "—"}</span>;
  return <span className="text-muted-foreground">Not enough sales</span>;
}

export function ReorderBoard() {
  const [rows, setRows] = useState<Forecast[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<{ forecasts: Forecast[] }>("/api/tenant/forecasts").then((res) => {
      if (!live) return;
      if (res.error) setError(res.error.message);
      else setRows(res.data!.forecasts);
    });
    return () => {
      live = false;
    };
  }, []);

  async function refresh() {
    setBusy(true);
    setError(null);
    const res = await apiPost<{ forecasts: Forecast[] }>("/api/tenant/forecasts", {});
    setBusy(false);
    if (res.error) return setError(res.error.message);
    setRows(res.data!.forecasts);
  }

  if (!rows) return error ? <p className="text-sm text-destructive">{error}</p> : null;
  const computed = rows[0]?.computedAt ? new Date(rows[0].computedAt).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Days of cover</CardTitle>
          <CardDescription>
            From each tank&apos;s book level and the last 28 days of sales, with busier and quieter weekdays taken into account. Assumes a 2-day lead time and 1 day of safety stock.
            {computed ? ` Worked out ${computed}.` : ""}
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void refresh()}>
          <RefreshCw className="size-4" aria-hidden />
          Work out again
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {error ? <p role="status" className="text-sm text-destructive">{error}</p> : null}
        {rows.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="p-2 font-medium">Tank</th>
                  <th className="p-2 text-right font-medium">In tank</th>
                  <th className="p-2 text-right font-medium">Sells a day</th>
                  <th className="p-2 text-right font-medium">Days of cover</th>
                  <th className="p-2 font-medium">Runs dry</th>
                  <th className="p-2 font-medium">Order</th>
                  <th className="p-2 text-right font-medium">Suggested</th>
                  <th className="p-2"><span className="sr-only">Why</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((f) => (
                  <Fragment key={f.tankId}>
                    <tr>
                      <td className="p-2">
                        {f.station} · {f.tank}
                        <span className="block text-xs text-muted-foreground">{f.product}</span>
                      </td>
                      <td className="p-2 text-right font-mono">
                        {L(f.currentLiters)}
                        <span className="block text-xs text-muted-foreground">of {L(f.capacity)}</span>
                      </td>
                      <td className="p-2 text-right font-mono">{f.sampleDays ? L(f.avgDailyLitres) : "—"}</td>
                      <td className="p-2 text-right font-mono">{f.daysOfCover == null ? "—" : f.daysOfCover.toLocaleString("en-NG", { maximumFractionDigits: 1 })}</td>
                      <td className="p-2 whitespace-nowrap">{f.runOutAt ? date(f.runOutAt) : "—"}</td>
                      <td className="p-2 whitespace-nowrap"><Urgency f={f} /></td>
                      <td className="p-2 text-right font-mono">{f.reorderLitres ? L(f.reorderLitres) : "—"}</td>
                      <td className="p-2">
                        <Button size="sm" variant="ghost" aria-expanded={open === f.tankId} onClick={() => setOpen((o) => (o === f.tankId ? null : f.tankId))}>Why?</Button>
                      </td>
                    </tr>
                    {open === f.tankId ? (
                      <tr>
                        <td colSpan={8} className="bg-muted/40 p-3 text-sm">
                          <p>{f.basis}</p>
                          {f.sampleDays ? (
                            <p className="mt-2 text-xs text-muted-foreground">
                              Weekday pattern (1 = an average day): {f.weekdayFactors.map((x, i) => `${DAYS[i]} ${x.toFixed(2)}`).join(" · ")}
                            </p>
                          ) : null}
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No active tanks yet.</p>
        )}
      </CardContent>
    </Card>
  );
}
