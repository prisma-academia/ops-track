import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { depotExposure } from "@/lib/fleet/depot-exposure";
import { Money, Litres } from "@/components/ds/figures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const BOOK_LABEL: Record<string, string> = { "1310": "In transit (1310)", "1320": "At the depot (1320)", "1400": "Supplier prepayments (1400)" };

/** FLT-008 (US-8.4): product paid or ordered but not lifted, supplier credit notes and stock on the road. */
export default async function DepotExposurePage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_REPORTS_READ.key);
  const x = await depotExposure(actor.tenantId);
  const t = x.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Depot stock &amp; exposure</h1>
          <p className="text-sm text-muted-foreground">Product you have bought but not lifted, what suppliers owe you for shortages, and product on trucks now. Valued at order cost (price + loading).</p>
        </div>
        <Button asChild size="sm" variant="outline"><a href="/api/tenant/fleet/exposure/export" download>Export CSV</a></Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card>
          <CardHeader className="pb-2"><CardDescription>At the depot, not lifted</CardDescription><CardTitle className="text-xl"><Money value={t.atDepotValue} /></CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground"><Litres value={t.atDepotLitres} decimals={0} /> across {x.orders.filter((o) => o.unlifted > 0).length} orders</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Paid, not lifted</CardDescription><CardTitle className="text-xl"><Money value={t.paidNotLifted} /></CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground">Money with suppliers beyond product lifted{t.owedToSupplier > 0 ? <> · you owe <Money value={t.owedToSupplier} /> on lifted product</> : null}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>In transit</CardDescription><CardTitle className="text-xl"><Money value={t.inTransitValue} /></CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground"><Litres value={t.inTransitLitres} decimals={0} /> on {x.transit.length} trucks{t.inTransitUnpriced ? ` · ${t.inTransitUnpriced} without an order price` : ""}</CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardDescription>Supplier credit notes due</CardDescription><CardTitle className="text-xl"><Money value={t.creditValue} /></CardTitle></CardHeader>
          <CardContent className="text-sm text-muted-foreground"><Litres value={t.creditLitres} decimals={0} /> short-supplied on {x.credits.length} orders</CardContent>
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader className="pb-2"><CardTitle className="text-base">By depot</CardTitle></CardHeader>
          <CardContent>
            {x.depots.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing waiting at a depot.</p>
            ) : (
              <Table>
                <TableHeader><TableRow><TableHead>Depot</TableHead><TableHead>Product</TableHead><TableHead className="text-right">Not lifted</TableHead><TableHead className="text-right">Value</TableHead><TableHead className="text-right">Paid, not lifted</TableHead><TableHead className="text-right">Oldest</TableHead></TableRow></TableHeader>
                <TableBody>
                  {x.depots.map((d) => (
                    <TableRow key={`${d.depot}|${d.productType}`}>
                      <TableCell className="font-medium">{d.depot}</TableCell>
                      <TableCell>{d.productType}</TableCell>
                      <TableCell className="text-right"><Litres value={d.unlifted} decimals={0} /></TableCell>
                      <TableCell className="text-right"><Money value={d.unliftedValue} /></TableCell>
                      <TableCell className="text-right"><Money value={d.paidNotLifted} /></TableCell>
                      <TableCell className="text-right">{d.oldestDays} days</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Ageing of unlifted product</CardTitle><CardDescription>From the order date</CardDescription></CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {x.ageing.map((b) => (
                <li key={b.key} className="flex items-center justify-between gap-2">
                  <span>{b.label}{b.key === "d60p" && b.orders > 0 ? <Badge variant="destructive" className="ml-2">Check</Badge> : null}</span>
                  <span className="text-right"><Money value={b.value} /> <span className="text-muted-foreground">· <Litres value={b.litres} decimals={0} /> · {b.orders}</span></span>
                </li>
              ))}
            </ul>
            {x.books.length > 0 && (
              <div className="mt-4 border-t pt-3">
                <p className="mb-2 text-sm font-medium">In the books</p>
                <ul className="space-y-1 text-sm">
                  {x.books.map((b) => (
                    <li key={b.code} className="flex justify-between gap-2"><span className="text-muted-foreground">{BOOK_LABEL[b.code] ?? b.name}</span><Money value={b.balance} signed /></li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-muted-foreground">Ledger balances of the same accounts. A gap means some lifting or payments are not posted yet.</p>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Orders with product at the depot</CardTitle></CardHeader>
        <CardContent>
          {x.orders.length === 0 ? (
            <p className="text-sm text-muted-foreground">Every confirmed order is lifted.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Supplier</TableHead><TableHead>Depot</TableHead><TableHead className="text-right">Ordered</TableHead><TableHead className="text-right">Lifted</TableHead><TableHead className="text-right">Not lifted</TableHead><TableHead className="text-right">Paid, not lifted</TableHead><TableHead className="text-right">Age</TableHead></TableRow></TableHeader>
              <TableBody>
                {x.orders.map((o) => (
                  <TableRow key={o.orderId}>
                    <TableCell><Link className="underline-offset-2 hover:underline" href={`/admin/fleet/orders/${o.orderId}`}>{o.reference ?? "Order"}</Link> <span className="text-muted-foreground">{o.productType}</span></TableCell>
                    <TableCell>{o.supplier}</TableCell>
                    <TableCell>{o.depot}</TableCell>
                    <TableCell className="text-right"><Litres value={o.ordered} decimals={0} /></TableCell>
                    <TableCell className="text-right"><Litres value={o.lifted} decimals={0} /></TableCell>
                    <TableCell className="text-right"><Litres value={o.unlifted} decimals={0} /> <span className="text-muted-foreground">· <Money value={o.unliftedValue} compact /></span></TableCell>
                    <TableCell className="text-right"><Money value={o.paidNotLifted} /></TableCell>
                    <TableCell className="text-right">{o.ageDays} days</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">On the road</CardTitle><CardDescription>Loaded, less drops and logged losses</CardDescription></CardHeader>
          <CardContent>
            {x.transit.length === 0 ? (
              <p className="text-sm text-muted-foreground">No product on the road.</p>
            ) : (
              <Table>
                <TableHeader><TableRow><TableHead>Truck</TableHead><TableHead>To</TableHead><TableHead className="text-right">On truck</TableHead><TableHead className="text-right">Value</TableHead><TableHead className="text-right">Days</TableHead></TableRow></TableHeader>
                <TableBody>
                  {x.transit.map((tr) => (
                    <TableRow key={tr.transportId}>
                      <TableCell><Link className="underline-offset-2 hover:underline" href={`/admin/fleet/transports/${tr.transportId}`}>{tr.truck ?? "Trip"}</Link> <span className="text-muted-foreground">{tr.productType}</span></TableCell>
                      <TableCell>{tr.destination}</TableCell>
                      <TableCell className="text-right"><Litres value={tr.onTruck} decimals={0} /></TableCell>
                      <TableCell className="text-right">{tr.value === null ? <span className="text-muted-foreground">No order price</span> : <Money value={tr.value} />}</TableCell>
                      <TableCell className="text-right">{tr.daysOnRoad}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Supplier credit notes due</CardTitle><CardDescription>Shortage recorded on the order, at the order price</CardDescription></CardHeader>
          <CardContent>
            {x.credits.length === 0 ? (
              <p className="text-sm text-muted-foreground">No supplier shortage recorded.</p>
            ) : (
              <Table>
                <TableHeader><TableRow><TableHead>Order</TableHead><TableHead>Supplier</TableHead><TableHead className="text-right">Short</TableHead><TableHead className="text-right">Credit due</TableHead></TableRow></TableHeader>
                <TableBody>
                  {x.credits.map((c) => (
                    <TableRow key={c.orderId}>
                      <TableCell><Link className="underline-offset-2 hover:underline" href={`/admin/fleet/orders/${c.orderId}`}>{c.reference ?? "Order"}</Link></TableCell>
                      <TableCell>{c.supplier}</TableCell>
                      <TableCell className="text-right"><Litres value={c.creditLitres} decimals={0} /></TableCell>
                      <TableCell className="text-right"><Money value={c.creditValue} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
