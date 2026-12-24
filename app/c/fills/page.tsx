import Link from "next/link";
import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { clientFills, isFillStatusGroup, type FillFilter } from "@/lib/client-portal/fills";
import { formatDateTime, formatLitres, formatMoney } from "@/lib/format";
import { StatusBadge } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PortalShell } from "../_components/portal-shell";
import { fillStatusLabel, fillStatusTone } from "../_components/fill-labels";

export const metadata = { title: "Fills" };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATUS_OPTIONS = [
  { value: "", label: "Any status" },
  { value: "fuelled", label: "Fuelled" },
  { value: "waiting", label: "Waiting" },
  { value: "stopped", label: "Cancelled or reversed" },
] as const;

/**
 * COM-004: every fill on the account, paged and filterable (period, vehicle,
 * status), with a PDF receipt for each fuelled one. Replaces the old
 * dashboard "Fuel Dispenses" tab that showed the latest 20 only.
 */
export default async function ClientFillsPage({ searchParams }: { searchParams: Promise<{ page?: string; from?: string; to?: string; vehicle?: string; status?: string }> }) {
  const sp = await searchParams;
  const { actor, tenant, timeZone, postpaid } = await loadPortalPage();
  const datesOk = (!sp.from || DATE.test(sp.from)) && (!sp.to || DATE.test(sp.to));
  const filter: FillFilter = {
    from: datesOk ? sp.from || null : null,
    to: datesOk ? sp.to || null : null,
    vehicleId: sp.vehicle && sp.vehicle.length <= 64 ? sp.vehicle : null,
    status: isFillStatusGroup(sp.status) ? sp.status : null,
  };
  const f = await clientFills({ tenantId: actor.tenantId, clientId: actor.clientId, page: Number(sp.page) || 1, filter, timeZone });
  const q = (page: number) => {
    const p = new URLSearchParams();
    if (filter.from) p.set("from", filter.from);
    if (filter.to) p.set("to", filter.to);
    if (filter.vehicleId) p.set("vehicle", filter.vehicleId);
    if (filter.status) p.set("status", filter.status);
    p.set("page", String(page));
    return `/fills?${p.toString()}`;
  };

  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <section className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Fuelled in this view</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{f.totals.fills}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Litres</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatLitres(f.totals.liters)}</p>
        </div>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-xs text-muted-foreground">Amount</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(f.totals.amount)}</p>
        </div>
      </section>

      <section className="rounded-xl border border-border bg-card">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-border px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold">Fills</h2>
            <p className="text-xs text-muted-foreground">Every fill on your account, newest first. Fuelled ones have a PDF receipt.</p>
          </div>
          <form method="get" action="/fills" className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">From<Input type="date" name="from" defaultValue={filter.from ?? ""} className="h-8 w-40" /></label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">To<Input type="date" name="to" defaultValue={filter.to ?? ""} className="h-8 w-40" /></label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Vehicle
              <select name="vehicle" defaultValue={filter.vehicleId ?? ""} className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground">
                <option value="">All vehicles</option>
                {f.vehicles.map((v) => (
                  <option key={v.id} value={v.id}>{v.plateNumber}{v.isActive ? "" : " (removed)"}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              Status
              <select name="status" defaultValue={filter.status ?? ""} className="h-8 rounded-md border border-input bg-background px-2 text-sm text-foreground">
                {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </label>
            <Button type="submit" size="sm" variant="outline">Show</Button>
          </form>
        </header>
        {!datesOk ? <p className="px-4 py-2 text-xs text-destructive">Use full dates (YYYY-MM-DD). Showing every date instead.</p> : null}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2">When</th>
                <th className="px-4 py-2">Station</th>
                <th className="px-4 py-2">Vehicle</th>
                <th className="px-4 py-2">Driver</th>
                <th className="px-4 py-2 text-right">Litres</th>
                <th className="px-4 py-2 text-right">Price / L</th>
                <th className="px-4 py-2 text-right">Amount</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2"><span className="sr-only">Receipt</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {f.lines.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-8 text-center text-muted-foreground">No fills match.</td></tr>
              ) : (
                f.lines.map((o) => (
                  <tr key={o.id}>
                    <td className="whitespace-nowrap px-4 py-2">{formatDateTime(o.at, timeZone)}</td>
                    <td className="px-4 py-2">{o.stationName ?? "—"}</td>
                    <td className="px-4 py-2 font-mono">{o.plateNumber ?? "—"}</td>
                    <td className="px-4 py-2">{o.driverName ?? "—"}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatLitres(o.liters)} <span className="text-xs text-muted-foreground">{o.productType}</span></td>
                    <td className="px-4 py-2 text-right tabular-nums">{formatMoney(o.pricePerLiter)}</td>
                    <td className="px-4 py-2 text-right font-medium tabular-nums">{formatMoney(o.totalAmount)}</td>
                    <td className="px-4 py-2"><StatusBadge status={fillStatusTone(o.status, o.decisionNote)}>{fillStatusLabel(o.status, o.decisionNote)}</StatusBadge></td>
                    <td className="px-4 py-2 text-right">
                      {o.hasReceipt ? <a className="text-xs underline" href={`/api/client/documents/receipt/${o.id}?inline=1`} target="_blank" rel="noopener">Receipt PDF</a> : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <footer className="flex items-center justify-between border-t border-border px-4 py-3 text-xs text-muted-foreground">
          <span>Page {f.page} of {f.pages} · {f.total} fills</span>
          <span className="flex gap-2">
            {f.page > 1 ? <Link className="underline" href={q(f.page - 1)}>Newer</Link> : null}
            {f.page < f.pages ? <Link className="underline" href={q(f.page + 1)}>Older</Link> : null}
          </span>
        </footer>
      </section>
    </PortalShell>
  );
}
