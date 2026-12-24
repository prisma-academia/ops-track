import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { transporterBalance, transporterStatement } from "@/lib/fleet/settlement";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const naira = (n: number) => `${n < 0 ? "−" : ""}₦${Math.abs(n).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium" });
const balanceText = (n: number) => (n > 0 ? `${naira(n)} owed to the transporter` : n < 0 ? `${naira(-n)} owed by the transporter` : "Settled up");

function monthRange(month?: string) {
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : new Date().toISOString().slice(0, 7);
  const [y, mo] = m.split("-").map(Number);
  return { month: m, from: new Date(Date.UTC(y, mo - 1, 1)), to: new Date(Date.UTC(y, mo, 1)), prev: new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7), next: new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7) };
}

/** FLT-005 (US-10.2): a transporter's monthly statement and current balance. */
export default async function TransporterStatementPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ month?: string }> }) {
  const [{ id }, { month }] = await Promise.all([params, searchParams]);
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key);
  const r = monthRange(month);
  const [st, now] = await Promise.all([transporterStatement(actor.tenantId, id, r.from, r.to), transporterBalance(actor.tenantId, id)]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">{st.transporter.name}: statement</h1>
          <p className="text-sm text-muted-foreground">Today: {balanceText(now.balance)}</p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" size="sm"><Link href={`?month=${r.prev}`}>Previous month</Link></Button>
          <Button asChild variant="outline" size="sm"><Link href={`?month=${r.next}`}>Next month</Link></Button>
          <Button asChild variant="outline" size="sm"><a href={`/api/tenant/fleet/transporters/${id}/statement/export?month=${r.month}&format=pdf`} download>PDF</a></Button>
          <Button asChild variant="outline" size="sm"><a href={`/api/tenant/fleet/transporters/${id}/statement/export?month=${r.month}&format=csv`} download>CSV</a></Button>
          <Button asChild variant="ghost" size="sm"><Link href={`/admin/fleet/transporters/${id}`}>Back</Link></Button>
        </div>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{new Date(r.from).toLocaleDateString("en-NG", { month: "long", year: "numeric", timeZone: "UTC" })}</CardTitle>
          <CardDescription>Approved trip settlements add to what is owed; payments reduce it; accepted disputes on approved settlements are adjustments, dated when accepted.</CardDescription>
        </CardHeader>
        <CardContent>
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-2 font-medium">Date</th>
                <th className="py-2 font-medium">Item</th>
                <th className="py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="py-1.5">{day(st.from)}</td>
                <td className="py-1.5 font-medium">Opening balance</td>
                <td className="py-1.5 text-right tabular-nums">{naira(st.opening)}</td>
              </tr>
              {st.entries.map((e, i) => (
                <tr key={i} className="border-t">
                  <td className="py-1.5">{day(e.date)}</td>
                  <td className="py-1.5">
                    {e.transportId ? <Link className="underline-offset-2 hover:underline" href={`/admin/fleet/transports/${e.transportId}`}>{e.label}</Link> : e.label}
                    {e.lines?.deductions.length ? <span className="text-muted-foreground"> · {e.lines.deductions.length} deduction{e.lines.deductions.length === 1 ? "" : "s"}</span> : null}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{naira(e.amount)}</td>
                </tr>
              ))}
              <tr className="border-t font-semibold">
                <td className="py-2" />
                <td className="py-2">Closing balance</td>
                <td className="py-2 text-right tabular-nums">{naira(st.closing)}</td>
              </tr>
            </tbody>
          </table>
          {st.entries.length === 0 && <p className="pt-2 text-sm text-muted-foreground">No settlements or payments this month.</p>}
        </CardContent>
      </Card>
    </div>
  );
}
