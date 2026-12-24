import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { clientAnalytics, type AnomalyKind } from "@/lib/client-portal/analytics";
import { formatDateTime, formatLitres, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { clientCan } from "@/lib/auth/permissions";
import { PortalShell } from "../_components/portal-shell";
import { BreakdownChart, DailyLitresChart } from "./analytics-charts";

export const metadata = { title: "Analytics" };

const ANOMALY_LABEL: Record<AnomalyKind, string> = {
  two_fills_one_day: "Two fills in one day",
  over_tank_capacity: "More than the tank holds",
  odometer_went_back: "Odometer went back",
};

/** COM-004 (US-11.7, US-11.5): use per vehicle, misuse flags, and how long the prepaid balance lasts. */
export default async function ClientAnalyticsPage() {
  const { actor, tenant, timeZone, postpaid } = await loadPortalPage();
  const a = await clientAnalytics(actor.tenantId, actor.clientId, timeZone);
  const maxLiters = Math.max(1, ...a.usage.map((u) => u.liters));
  const flagged = a.usage.flatMap((u) => u.anomalies.map((x) => ({ ...x, plate: u.plateNumber })));

  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <section className="grid gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Litres, last {a.days} days</p><p className="mt-1 text-2xl font-semibold tabular-nums">{formatLitres(a.totals.liters)}</p></div>
        <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Spend, last {a.days} days</p><p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(a.totals.amount)}</p></div>
        <div className="rounded-xl border border-border bg-card p-4"><p className="text-xs text-muted-foreground">Fills</p><p className="mt-1 text-2xl font-semibold tabular-nums">{a.totals.fills}</p></div>
        <div className="rounded-xl border border-border bg-card p-4">
          {a.burn ? (
            <>
              <p className="text-xs text-muted-foreground">Prepaid balance lasts</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{a.burn.daysLeft === null ? "—" : `~${a.burn.daysLeft} days`}</p>
              <p className="text-xs text-muted-foreground">At {formatMoney(a.burn.perDay)} a day (last {a.burn.windowDays} days)</p>
            </>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">Flags to check</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums">{a.totals.anomalies}</p>
            </>
          )}
        </div>
      </section>
      {a.burn && a.burn.daysLeft !== null && a.burn.daysLeft <= 3 ? (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
          Your prepaid balance runs out in about {a.burn.daysLeft} days at the current pace. Top up to keep your drivers fuelling.
        </p>
      ) : null}

      {/* COM-004: richer charts (litres per day, where the money went). */}
      <section className="rounded-xl border border-border bg-card p-4">
        <DailyLitresChart days={a.daily} />
      </section>
      <section className="grid gap-3 lg:grid-cols-2">
        <div className="rounded-xl border border-border bg-card p-4"><BreakdownChart title="Spend by station" keyHeader="Station" rows={a.byStation} /></div>
        <div className="rounded-xl border border-border bg-card p-4"><BreakdownChart title="Spend by product" keyHeader="Product" rows={a.byProduct} /></div>
      </section>

      <section className="rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Use per vehicle</h2>
            <p className="text-xs text-muted-foreground">Last {a.days} days. L/100 km needs an odometer reading at two fills or more.</p>
          </div>
          {clientCan(actor, "billing") ? (
            <Button asChild size="sm" variant="outline"><a href="/api/client/analytics/export">Download CSV</a></Button>
          ) : null}
        </header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2">Vehicle</th><th className="px-4 py-2">Litres</th><th className="px-4 py-2 text-right">Fills</th><th className="px-4 py-2 text-right">L / day</th><th className="px-4 py-2 text-right">L / 100 km</th><th className="px-4 py-2 text-right">Spend</th><th className="px-4 py-2">Flags</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {a.usage.length === 0 ? <tr><td colSpan={7} className="px-4 py-8 text-center text-muted-foreground">No vehicles yet.</td></tr> : null}
              {a.usage.map((u) => (
                <tr key={u.vehicleId}>
                  <td className="px-4 py-2 font-medium">{u.plateNumber}</td>
                  <td className="px-4 py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-2 w-32 overflow-hidden rounded bg-muted" aria-hidden><div className="h-full bg-primary" style={{ width: `${(u.liters / maxLiters) * 100}%` }} /></div>
                      <span className="tabular-nums">{formatLitres(u.liters)}</span>
                    </div>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{u.fills}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{u.litersPerDay}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{u.litersPer100Km ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatMoney(u.amount)}</td>
                  <td className="px-4 py-2">{u.anomalies.length ? <Badge variant="outline" className="border-amber-400 text-amber-800 dark:text-amber-300">{u.anomalies.length}</Badge> : <span className="text-muted-foreground">—</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Flags to check</h2><p className="text-xs text-muted-foreground">Not proof of misuse: ask the driver first.</p></header>
        <ul className="divide-y divide-border text-sm">
          {flagged.length === 0 ? <li className="px-4 py-6 text-center text-muted-foreground">Nothing unusual in the last {a.days} days.</li> : null}
          {flagged.map((f) => (
            <li key={`${f.kind}-${f.fillId}`} className="flex flex-wrap justify-between gap-2 px-4 py-2">
              <span><span className="font-medium">{f.plate}</span> · {ANOMALY_LABEL[f.kind]} · <span className="text-muted-foreground">{f.detail}</span></span>
              <span className="text-muted-foreground">{formatDateTime(f.at, timeZone)}</span>
            </li>
          ))}
        </ul>
      </section>
    </PortalShell>
  );
}
