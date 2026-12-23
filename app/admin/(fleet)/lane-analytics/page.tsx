import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { DEFAULT_DEMURRAGE_FREE_HOURS, laneAnalytics } from "@/lib/fleet/lane-analytics";
import { lanePnl } from "@/lib/fleet/lane-pnl";
import { LaneTermsDialog } from "@/components/fleet/lane-terms-dialog";
import { Money, Litres } from "@/components/ds/figures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const DAY = 86_400_000;
const h = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("en-NG", { maximumFractionDigits: 1 })} h`);
const pct = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })} %`;
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const isYmd = (s: string | undefined) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
const when = (s: string) => new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });

type Group = { key: string; label: string; trips: number; avgTransitH: number | null; avgDwellH: number | null; avgTurnaroundH: number | null; demurrageH: number; demurrageCost: number; lossPct: number; outliers: number };

function GroupTable({ rows, extra }: { rows: (Group & { utilisationPct?: number })[]; extra?: "utilisation" }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No finished trips in this period.</p>;
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead><TableHead className="text-right">Trips</TableHead><TableHead className="text-right">Transit</TableHead><TableHead className="text-right">Waiting at drop</TableHead>
          <TableHead className="text-right">Turnaround</TableHead><TableHead className="text-right">Demurrage</TableHead><TableHead className="text-right">Loss</TableHead>
          {extra === "utilisation" && <TableHead className="text-right">On trips</TableHead>}
          <TableHead className="text-right">Outliers</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key}>
            <TableCell className="font-medium">{r.label}</TableCell>
            <TableCell className="text-right">{r.trips}</TableCell>
            <TableCell className="text-right">{h(r.avgTransitH)}</TableCell>
            <TableCell className="text-right">{h(r.avgDwellH)}</TableCell>
            <TableCell className="text-right">{h(r.avgTurnaroundH)}</TableCell>
            <TableCell className="text-right">{h(r.demurrageH)}{r.demurrageCost > 0 ? <> · <Money value={r.demurrageCost} /></> : null}</TableCell>
            <TableCell className="text-right">{pct(r.lossPct)}</TableCell>
            {extra === "utilisation" && <TableCell className="text-right">{pct(r.utilisationPct ?? 0)}</TableCell>}
            <TableCell className="text-right">{r.outliers ? <Badge variant="destructive">{r.outliers}</Badge> : "0"}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** FLT-009 (US-9.6): turnaround, demurrage and losses per lane, truck, transporter and driver. */
export default async function LaneAnalyticsPage({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_REPORTS_READ.key);
  const sp = await searchParams;
  const to = isYmd(sp.to) ? new Date(`${sp.to}T23:59:59.999Z`) : new Date();
  const fromRaw = isYmd(sp.from) ? new Date(`${sp.from}T00:00:00.000Z`) : new Date(to.getTime() - 90 * DAY);
  const from = fromRaw > to || to.getTime() - fromRaw.getTime() > 400 * DAY ? new Date(to.getTime() - 90 * DAY) : fromRaw;
  const [a, pnl] = await Promise.all([laneAnalytics(actor.tenantId, { from, to }), lanePnl(actor.tenantId, { from, to })]);
  const canEdit = hasPermission(actor, PERMISSIONS.TENANT_FLEET_SETTINGS_WRITE.key);
  const t = a.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Lane analytics</h1>
          <p className="text-sm text-muted-foreground">From trip times: transit (departed → arrived), waiting at the drop (arrived → completed), turnaround (dispatched → completed). Trips dispatched {ymd(from)} to {ymd(to)}.</p>
        </div>
        <form className="flex flex-wrap items-end gap-2" method="get">
          <label className="grid gap-1 text-sm">From<Input type="date" name="from" defaultValue={ymd(from)} /></label>
          <label className="grid gap-1 text-sm">To<Input type="date" name="to" defaultValue={ymd(to)} /></label>
          <Button type="submit" variant="outline">Show</Button>
        </form>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card><CardHeader className="pb-2"><CardDescription>Finished trips</CardDescription><CardTitle className="text-xl">{t.trips}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground"><Litres value={t.litresCarried} decimals={0} /> carried</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Average transit</CardDescription><CardTitle className="text-xl">{h(t.avgTransitH)}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">Depot wait {h(t.avgDepotWaitH)}</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Average turnaround</CardDescription><CardTitle className="text-xl">{h(t.avgTurnaroundH)}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground">Waiting at drop {h(t.avgDwellH)}</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Demurrage</CardDescription><CardTitle className="text-xl">{h(t.demurrageH)}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground"><Money value={t.demurrageCost} /> at lane rates</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Loss</CardDescription><CardTitle className="text-xl">{pct(t.lossPct)}</CardTitle></CardHeader><CardContent className="text-sm text-muted-foreground"><Litres value={t.lossLitres} decimals={0} /> · {t.outliers} outlier trips</CardContent></Card>
      </div>

      {a.waiting.length > 0 && (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Waiting at the destination now</CardTitle><CardDescription>Arrived and not yet completed: the demurrage clock</CardDescription></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Truck</TableHead><TableHead>Lane</TableHead><TableHead>Arrived</TableHead><TableHead className="text-right">Waited</TableHead><TableHead className="text-right">Demurrage</TableHead></TableRow></TableHeader>
              <TableBody>
                {a.waiting.map((w) => (
                  <TableRow key={w.id}>
                    <TableCell><Link className="underline-offset-2 hover:underline" href={`/admin/fleet/transports/${w.id}`}>{w.truck ?? "Trip"}</Link></TableCell>
                    <TableCell>{w.lane}</TableCell>
                    <TableCell>{when(w.arrivedAt)}</TableCell>
                    <TableCell className="text-right">{h(w.waitedH)} <span className="text-muted-foreground">of {h(w.freeH)} free</span></TableCell>
                    <TableCell className="text-right">{w.demurrageH > 0 ? <Badge variant="destructive">{h(w.demurrageH)}{w.demurrageCost > 0 ? ` · ₦${w.demurrageCost.toLocaleString("en-NG")}` : ""}</Badge> : "Not yet"}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">By lane</CardTitle><CardDescription>Trips without a lane are grouped by their places. Set lanes up in Places &amp; lanes.</CardDescription></CardHeader>
        <CardContent>
          {a.lanes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No finished trips in this period.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Lane</TableHead><TableHead className="text-right">Trips</TableHead><TableHead className="text-right">Transit (normal)</TableHead><TableHead className="text-right">Waiting at drop</TableHead><TableHead className="text-right">Turnaround</TableHead><TableHead className="text-right">Demurrage</TableHead><TableHead className="text-right">Loss</TableHead><TableHead className="text-right">Outliers</TableHead><TableHead /></TableRow></TableHeader>
              <TableBody>
                {a.lanes.map((l) => (
                  <TableRow key={l.key}>
                    <TableCell className="font-medium">{l.label}{l.distanceKm ? <span className="text-muted-foreground"> · {l.distanceKm} km</span> : null}{!l.laneId && <Badge variant="outline" className="ml-2">No lane</Badge>}</TableCell>
                    <TableCell className="text-right">{l.trips}</TableCell>
                    <TableCell className="text-right">{h(l.avgTransitH)} <span className="text-muted-foreground">({h(l.standardTransitHours)})</span></TableCell>
                    <TableCell className="text-right">{h(l.avgDwellH)}</TableCell>
                    <TableCell className="text-right">{h(l.avgTurnaroundH)}</TableCell>
                    <TableCell className="text-right">{h(l.demurrageH)}{l.demurrageCost > 0 ? <> · <Money value={l.demurrageCost} /></> : null}</TableCell>
                    <TableCell className="text-right">{pct(l.lossPct)}</TableCell>
                    <TableCell className="text-right">{l.outliers ? <Badge variant="destructive">{l.outliers}</Badge> : "0"}</TableCell>
                    <TableCell className="text-right">
                      {canEdit && l.laneId ? <LaneTermsDialog laneId={l.laneId} label={l.label} standardTransitHours={l.standardTransitHours} freeHours={l.freeHours} ratePerDay={l.ratePerDay} defaultFreeHours={DEFAULT_DEMURRAGE_FREE_HOURS} /> : null}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">Lane P&amp;L</CardTitle>
          <CardDescription>Finished trips: drop sales value, less product at order cost (price + loading), haulage (settlement net, else rate × litres, plus onward drops you pay for) and driver expenses. Demurrage is not included.{pnl.totals.unpriced ? ` ${pnl.totals.unpriced} trip${pnl.totals.unpriced === 1 ? "" : "s"} without an order have no product cost.` : ""}</CardDescription>
        </CardHeader>
        <CardContent>
          {pnl.lanes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No finished trips in this period.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Lane</TableHead><TableHead className="text-right">Trips</TableHead><TableHead className="text-right">Revenue</TableHead><TableHead className="text-right">Product</TableHead><TableHead className="text-right">Haulage</TableHead><TableHead className="text-right">Trip cash</TableHead><TableHead className="text-right">Margin</TableHead><TableHead className="text-right">Per litre</TableHead></TableRow></TableHeader>
              <TableBody>
                {pnl.lanes.map((l) => (
                  <TableRow key={l.key}>
                    <TableCell className="font-medium">{l.label}</TableCell>
                    <TableCell className="text-right">{l.trips}</TableCell>
                    <TableCell className="text-right"><Money value={l.revenue} /></TableCell>
                    <TableCell className="text-right"><Money value={l.productCost} /></TableCell>
                    <TableCell className="text-right"><Money value={l.haulage} /></TableCell>
                    <TableCell className="text-right"><Money value={l.tripCash} /></TableCell>
                    <TableCell className="text-right font-medium"><Money value={l.margin} /></TableCell>
                    <TableCell className="text-right"><Money value={l.marginPerLitre} /></TableCell>
                  </TableRow>
                ))}
                <TableRow className="font-semibold">
                  <TableCell>All lanes</TableCell>
                  <TableCell className="text-right">{pnl.totals.trips}</TableCell>
                  <TableCell className="text-right"><Money value={pnl.totals.revenue} /></TableCell>
                  <TableCell className="text-right"><Money value={pnl.totals.productCost} /></TableCell>
                  <TableCell className="text-right"><Money value={pnl.totals.haulage} /></TableCell>
                  <TableCell className="text-right"><Money value={pnl.totals.tripCash} /></TableCell>
                  <TableCell className="text-right"><Money value={pnl.totals.margin} /></TableCell>
                  <TableCell className="text-right"><Money value={pnl.totals.litres > 0 ? Math.round((pnl.totals.margin / pnl.totals.litres) * 100) / 100 : 0} /></TableCell>
                </TableRow>
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Trips that stand out</CardTitle><CardDescription>Transit over 1.5 × normal, or loss over 0.5 %</CardDescription></CardHeader>
        <CardContent>
          {a.outlierTrips.length === 0 ? (
            <p className="text-sm text-muted-foreground">None in this period.</p>
          ) : (
            <ul className="space-y-2 text-sm">
              {a.outlierTrips.map((o) => (
                <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2">
                  <span><Link className="font-medium underline-offset-2 hover:underline" href={`/admin/fleet/transports/${o.id}`}>{o.truck ?? "Trip"}</Link> <span className="text-muted-foreground">· {o.lane}{o.driver ? ` · ${o.driver}` : ""}</span></span>
                  <span className="text-muted-foreground">{o.reasons.join(" · ")}</span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6">
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">By truck</CardTitle><CardDescription>On trips = share of the period the truck was on a trip</CardDescription></CardHeader><CardContent><GroupTable rows={a.trucks} extra="utilisation" /></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">By transporter</CardTitle></CardHeader><CardContent><GroupTable rows={a.transporters} /></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardTitle className="text-base">By driver</CardTitle></CardHeader><CardContent><GroupTable rows={a.drivers} /></CardContent></Card>
      </div>
    </div>
  );
}
