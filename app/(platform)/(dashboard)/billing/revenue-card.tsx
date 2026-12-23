"use client";

import { useEffect, useState } from "react";
import { apiGet } from "@/lib/client/api";
import { formatNaira } from "@/lib/billing/money";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Month = {
  month: string;
  invoicedKobo: string;
  vatKobo: string;
  collectedKobo: string;
  mrrKobo: string;
  newKobo: string;
  expansionKobo: string;
  contractionKobo: string;
  churnedKobo: string;
  paying: number;
};
type Report = { months: Month[]; byPlan: { code: string; name: string; subscriptions: number; mrrKobo: string; share: number | null }[]; mrrNowKobo: string };

const naira = (k: string) => formatNaira(BigInt(k));
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-NG", { month: "short", year: "numeric", timeZone: "UTC" });
const selectCls = "h-9 rounded-md border border-input bg-background px-2 text-sm";

/** CON-004: revenue report (MRR by plan, and month by month with MRR movement). */
export function RevenueCard() {
  const [months, setMonths] = useState("12");
  const [data, setData] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    apiGet<Report>(`/api/platform/billing/revenue?months=${months}`).then((r) => {
      if (!alive) return;
      setError(r.error?.message ?? null);
      setData(r.data ?? null);
    });
    return () => {
      alive = false;
    };
  }, [months]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Revenue report</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          MRR by plan uses today&apos;s paying subscriptions. The monthly table is rebuilt from invoices: invoiced is before VAT, collected is money that arrived (top-ups included), and MRR movement comes from paid subscription and renewal invoices spread over their periods (prorations left out).
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Months shown" className={selectCls} value={months} onChange={(e) => setMonths(e.target.value)}>
            <option value="6">Last 6 months</option>
            <option value="12">Last 12 months</option>
            <option value="24">Last 24 months</option>
          </select>
          <Button asChild size="sm" variant="outline">
            <a href={`/api/platform/billing/revenue/export?months=${months}`}>Export CSV</a>
          </Button>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {!data ? (
          !error && <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="mb-2 text-left font-medium">MRR by plan (now, ex VAT): {naira(data.mrrNowKobo)}</caption>
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Plan</th>
                    <th className="py-2 pr-3 text-right font-medium">Paying</th>
                    <th className="py-2 pr-3 text-right font-medium">MRR</th>
                    <th className="py-2 text-right font-medium">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {data.byPlan.length === 0 ? (
                    <tr><td colSpan={4} className="py-2 text-muted-foreground">No paying subscriptions yet.</td></tr>
                  ) : (
                    data.byPlan.map((p) => (
                      <tr key={p.code} className="border-t">
                        <td className="py-2 pr-3">{p.name}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{p.subscriptions}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{naira(p.mrrKobo)}</td>
                        <td className="py-2 text-right tabular-nums">{p.share === null ? "—" : `${(p.share * 100).toFixed(1)}%`}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <caption className="mb-2 text-left font-medium">Month by month</caption>
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Month</th>
                    <th className="py-2 pr-3 text-right font-medium">Invoiced</th>
                    <th className="py-2 pr-3 text-right font-medium">Collected</th>
                    <th className="py-2 pr-3 text-right font-medium">MRR</th>
                    <th className="py-2 pr-3 text-right font-medium">New</th>
                    <th className="py-2 pr-3 text-right font-medium">Expansion</th>
                    <th className="py-2 pr-3 text-right font-medium">Contraction</th>
                    <th className="py-2 pr-3 text-right font-medium">Churned</th>
                    <th className="py-2 text-right font-medium">Paying</th>
                  </tr>
                </thead>
                <tbody>
                  {[...data.months].reverse().map((m) => (
                    <tr key={m.month} className="border-t">
                      <td className="py-2 pr-3 whitespace-nowrap">{monthLabel(m.month)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.invoicedKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.collectedKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.mrrKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.newKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.expansionKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.contractionKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(m.churnedKobo)}</td>
                      <td className="py-2 text-right tabular-nums">{m.paying}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
