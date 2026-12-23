import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { AGE_BUCKETS, transporterAgeing } from "@/lib/fleet/transporter-ageing";
import { Money } from "@/components/ds/figures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata = { title: "Transporter balances" };

/** FLT-005 follow-up: what is owed to each transporter and what each owes, aged by settlement approval date. */
export default async function TransporterBalancesPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key, "FLEET");
  const a = await transporterAgeing(actor.tenantId);
  const total = (b: Record<string, number>) => Object.values(b).reduce((s, v) => s + v, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Transporter balances</h1>
          <p className="text-sm text-muted-foreground">Approved trip settlements less transport payments. Payments clear the oldest settlements first; what is left is aged from the day the settlement was approved.</p>
        </div>
        <Button asChild size="sm" variant="ghost"><Link href="/admin/fleet/transporters">Transporters</Link></Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardDescription>Owed to transporters</CardDescription><CardTitle className="text-xl"><Money value={total(a.totals.owedTo)} /></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Over 60 days: <Money value={a.totals.owedTo.d61_90 + a.totals.owedTo.d90p} /></CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Owed by transporters</CardDescription><CardTitle className="text-xl"><Money value={total(a.totals.owedBy)} /></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Deductions beyond the fee, not yet recovered</CardContent></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Paid ahead of settlements</CardDescription><CardTitle className="text-xl"><Money value={a.totals.overpaid} /></CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Payments with no approved settlement to clear yet</CardContent></Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">By transporter</CardTitle><CardDescription>Positive figures are owed to the transporter; the second line is what it owes you.</CardDescription></CardHeader>
        <CardContent>
          {a.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No approved settlements or transport payments yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Transporter</TableHead>
                  <TableHead className="text-right">Balance</TableHead>
                  {AGE_BUCKETS.map((b) => <TableHead key={b.key} className="text-right">{b.label}</TableHead>)}
                  <TableHead className="text-right">Oldest open</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {a.rows.map((r) => (
                  <TableRow key={r.transporterId}>
                    <TableCell className="font-medium">
                      <Link className="underline-offset-2 hover:underline" href={`/admin/fleet/transporters/${r.transporterId}/statement`}>{r.name}</Link>
                      {!r.active ? <Badge variant="outline" className="ml-2">Inactive</Badge> : null}
                      {r.overpaid > 0 ? <p className="text-xs text-muted-foreground">Paid ahead: <Money value={r.overpaid} /></p> : null}
                    </TableCell>
                    <TableCell className="text-right font-medium"><Money value={r.balance} /></TableCell>
                    {AGE_BUCKETS.map((b) => (
                      <TableCell key={b.key} className="text-right tabular-nums">
                        {r.owedTo[b.key] ? <Money value={r.owedTo[b.key]} /> : <span className="text-muted-foreground">—</span>}
                        {r.owedBy[b.key] ? <p className="text-xs text-destructive">owes <Money value={r.owedBy[b.key]} /></p> : null}
                      </TableCell>
                    ))}
                    <TableCell className="text-right">{r.oldestOpenDays === null ? "—" : `${r.oldestOpenDays} d`}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
