import Link from "next/link";
import { driverCashStatement } from "@/lib/fleet/driver-cash";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const naira = (n: number) => `${n < 0 ? "−" : ""}₦${Math.abs(n).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium" });
const METHOD: Record<string, string> = { CASH: "Cash", TRANSFER: "Transfer", SALARY_DEDUCTION: "Through pay", WRITE_OFF: "Written off" };
const balanceText = (n: number) => (n > 0 ? `${naira(n)} with the driver` : n < 0 ? `${naira(-n)} owed to the driver` : "Square");

/** FLT-010 follow-up: the driver's cash across trips (server component, shown as a tab on the driver page). */
export async function DriverCash({ tenantId, driverId }: { tenantId: string; driverId: string }) {
  const st = await driverCashStatement(tenantId, driverId);
  const s = st.summary;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader className="pb-2"><CardDescription>Open balance ({s.openTrips} trip{s.openTrips === 1 ? "" : "s"} not settled)</CardDescription><CardTitle className="text-xl">{balanceText(s.openBalance)}</CardTitle></CardHeader>{s.missingReceipts ? <CardContent className="text-xs text-muted-foreground">{s.missingReceipts} expense{s.missingReceipts === 1 ? "" : "s"} without a receipt</CardContent> : null}</Card>
        <Card><CardHeader className="pb-2"><CardDescription>Advanced / spent ({s.trips} trips)</CardDescription><CardTitle className="text-xl">{naira(s.advanced)} / {naira(s.spent)}</CardTitle></CardHeader></Card>
        <Card><CardHeader className="pb-2"><CardDescription>Settled trips</CardDescription><CardTitle className="text-xl">{s.settledTrips}</CardTitle></CardHeader>{s.writtenOff || s.throughPay ? <CardContent className="text-xs text-muted-foreground">{s.writtenOff ? `Written off ${naira(s.writtenOff)}` : ""}{s.writtenOff && s.throughPay ? " · " : ""}{s.throughPay ? `Through pay ${naira(s.throughPay)}` : ""}</CardContent> : null}</Card>
      </div>
      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-base">Trip cash</CardTitle><CardDescription>Advances given and money spent on each trip. Settle a trip from its trip page.</CardDescription></CardHeader>
        <CardContent>
          {st.trips.length === 0 ? (
            <p className="text-sm text-muted-foreground">No advances or expenses recorded for this driver.</p>
          ) : (
            <Table>
              <TableHeader><TableRow><TableHead>Trip</TableHead><TableHead className="text-right">Advanced</TableHead><TableHead className="text-right">Spent</TableHead><TableHead className="text-right">Balance</TableHead><TableHead>Settled</TableHead></TableRow></TableHeader>
              <TableBody>
                {st.trips.map((t) => (
                  <TableRow key={t.transportId}>
                    <TableCell><Link className="font-medium underline-offset-2 hover:underline" href={`/admin/fleet/transports/${t.transportId}`}>To {t.destination}</Link><p className="text-xs text-muted-foreground">{day(t.dispatchedAt)}{t.missingReceipts ? ` · ${t.missingReceipts} without receipt` : ""}</p></TableCell>
                    <TableCell className="text-right tabular-nums">{naira(t.advanced)}</TableCell>
                    <TableCell className="text-right tabular-nums">{naira(t.spent)}</TableCell>
                    <TableCell className="text-right tabular-nums">{naira(t.settled ? t.settled.balance : t.balance)}</TableCell>
                    <TableCell>{t.settled ? <span className="text-sm">{METHOD[t.settled.method] ?? t.settled.method} · {day(t.settled.settledAt)}{t.settled.pending ? <> <Badge variant="outline">Awaiting approval</Badge></> : null}</span> : <Badge variant="outline">{t.tripStatus === "IN_TRANSIT" ? "On the road" : "Not settled"}</Badge>}</TableCell>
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
