import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { complianceRegister, type AttentionItem } from "@/lib/fleet/compliance-register";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata = { title: "Fleet documents" };

const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-NG", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" });

function StatusBadge({ item }: { item: Pick<AttentionItem, "status" | "daysLeft" | "blocking"> }) {
  if (item.status === "missing") return <Badge variant="outline">Not recorded</Badge>;
  if (item.status === "expired") return <Badge variant="destructive">{item.blocking ? "Expired: blocks dispatch" : "Expired"}</Badge>;
  if (item.status === "expiring") return <Badge variant="secondary">{item.daysLeft === 0 ? "Expires today" : `${item.daysLeft} day${item.daysLeft === 1 ? "" : "s"} left`}</Badge>;
  return <Badge variant="outline">Valid</Badge>;
}

const subjectHref = (kind: "truck" | "driver", id: string) => (kind === "truck" ? `/admin/fleet/trucks/${id}` : `/admin/fleet/drivers/${id}`);

/** FLT-007 follow-up: every truck's and driver's documents in one place, with what needs doing first. */
export default async function FleetCompliancePage({ searchParams }: { searchParams: Promise<{ show?: string }> }) {
  const { show } = await searchParams;
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_TRUCKS_READ.key, "FLEET");
  const drivers = hasPermission(actor, PERMISSIONS.TENANT_FLEET_DRIVERS_READ.key);
  const r = await complianceRegister(actor.tenantId, { trucks: true, drivers });
  const all = show === "all";
  const t = r.totals;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Fleet documents</h1>
          <p className="text-sm text-muted-foreground">
            Licences, insurance, road-worthiness and permits for {t.trucks} truck{t.trucks === 1 ? "" : "s"}{drivers ? ` and ${t.drivers} driver${t.drivers === 1 ? "" : "s"}` : ""}. An expired licence, insurance or road-worthiness certificate blocks dispatch.
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant={all ? "outline" : "default"}><Link href="/admin/fleet/compliance">Needs attention</Link></Button>
          <Button asChild size="sm" variant={all ? "default" : "outline"}><Link href="/admin/fleet/compliance?show=all">Everything</Link></Button>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Card><CardHeader className="pb-2"><CardDescription>Blocked from dispatch</CardDescription><CardTitle className="text-xl">{t.blocked}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Expired documents</CardDescription><CardTitle className="text-xl">{t.expired}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Expiring within 30 days</CardDescription><CardTitle className="text-xl">{t.expiring}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Not recorded</CardDescription><CardTitle className="text-xl">{t.missing}</CardTitle></CardHeader><CardContent className="text-xs text-muted-foreground">Nothing blocks until a document is recorded.</CardContent></Card>
      </div>

      {!all ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Needs attention</CardTitle><CardDescription>Most urgent first. Renew a document on its truck or driver page.</CardDescription></CardHeader>
          <CardContent>
            {r.attention.length === 0 ? (
              <p className="text-sm text-muted-foreground">Every document is valid for at least 30 more days.</p>
            ) : (
              <Table>
                <TableHeader><TableRow><TableHead>Truck or driver</TableHead><TableHead>Transporter</TableHead><TableHead>Document</TableHead><TableHead>Expiry</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
                <TableBody>
                  {r.attention.map((a, i) => (
                    <TableRow key={`${a.kind}-${a.id}-${a.what}-${i}`}>
                      <TableCell className="font-medium"><Link className="underline-offset-2 hover:underline" href={subjectHref(a.kind, a.id)}>{a.name}</Link><span className="text-xs text-muted-foreground"> · {a.kind}</span></TableCell>
                      <TableCell>{a.transporter ?? "Own fleet"}</TableCell>
                      <TableCell>{a.what}</TableCell>
                      <TableCell>{a.expiresAt ? day(a.expiresAt) : "—"}</TableCell>
                      <TableCell><StatusBadge item={a} /></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">All trucks and drivers</CardTitle><CardDescription>The latest document of each type.</CardDescription></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Truck or driver</TableHead><TableHead>Transporter</TableHead><TableHead>Documents</TableHead><TableHead>Dispatch</TableHead></TableRow></TableHeader>
              <TableBody>
                {r.subjects.map((s) => (
                  <TableRow key={`${s.kind}-${s.id}`}>
                    <TableCell className="font-medium"><Link className="underline-offset-2 hover:underline" href={subjectHref(s.kind, s.id)}>{s.name}</Link><span className="text-xs text-muted-foreground"> · {s.kind}</span></TableCell>
                    <TableCell>{s.transporter ?? "Own fleet"}</TableCell>
                    <TableCell>
                      <ul className="space-y-1 text-sm">
                        {s.documents.map((d) => (
                          <li key={d.id} className="flex flex-wrap items-center gap-2">{d.label}{d.number ? <span className="text-muted-foreground">{d.number}</span> : null}<span className="text-muted-foreground">{day(d.expiresAt)}</span><StatusBadge item={d} /></li>
                        ))}
                        {s.missing.map((m) => <li key={m} className="flex items-center gap-2 text-muted-foreground">{m}<Badge variant="outline">Not recorded</Badge></li>)}
                      </ul>
                    </TableCell>
                    <TableCell>{s.blocked ? <Badge variant="destructive">Blocked</Badge> : <span className="text-sm text-muted-foreground">Can go</span>}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
