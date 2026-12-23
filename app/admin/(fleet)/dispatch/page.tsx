import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { dispatchBoard } from "@/lib/fleet/dispatch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const L = (n: number) => `${n.toLocaleString("en-NG")} L`;
const hoursSince = (iso: string, now: number) => Math.max(0, Math.round((now - new Date(iso).getTime()) / 3_600_000));
const at = (iso: string) => new Date(iso).toLocaleString("en-NG", { timeZone: "Africa/Lagos", weekday: "short", hour: "2-digit", minute: "2-digit" });
const hrs = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 1 })} h`;
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })}`;

/** FLT-009 follow-up: ETA or lateness on the road; the demurrage clock once arrived. */
function ClockLine({ clock }: { clock: Awaited<ReturnType<typeof dispatchBoard>>["trips"][number]["clock"] }) {
  if (clock.waitedH !== null) {
    if (clock.demurrageH > 0) {
      return <div className="text-xs font-medium text-destructive">Waiting {hrs(clock.waitedH)} · demurrage {hrs(clock.demurrageH)}{clock.demurrageCost > 0 ? ` (${naira(clock.demurrageCost)} so far)` : ""}</div>;
    }
    return <div className="text-xs text-muted-foreground">Waiting {hrs(clock.waitedH)} of {hrs(clock.freeH)} free</div>;
  }
  if (!clock.etaAt) return <div className="text-xs text-muted-foreground">No ETA (no lane history)</div>;
  if (clock.lateH !== null) return <div className="text-xs font-medium text-destructive">Late by {hrs(clock.lateH)} · was due {at(clock.etaAt)}</div>;
  return <div className="text-xs text-muted-foreground">ETA {at(clock.etaAt)}</div>;
}

async function load(tenantId: string) {
  const board = await dispatchBoard(tenantId);
  return { board, now: Date.now() };
}

/** FLT-003 (US-8.2): orders still to lift, trucks that can take them, trips on the road. */
export default async function DispatchBoardPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_TRANSPORTS_WRITE.key);
  const { board, now } = await load(actor.tenantId);
  const truckName = new Map(board.trucks.map((t) => [t.id, t]));
  const free = board.trucks.filter((t) => !t.busy && !t.blockers.length);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Dispatch board</h1>
        <p className="text-sm text-muted-foreground">
          {board.orders.length} order{board.orders.length === 1 ? "" : "s"} to lift · {free.length} of {board.trucks.length} trucks free · {board.trips.length} on the road
        </p>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <section aria-labelledby="to-lift" className="space-y-3 xl:col-span-2">
          <h2 id="to-lift" className="text-sm font-medium text-muted-foreground">Orders to lift</h2>
          {board.orders.length === 0 && <p className="text-sm text-muted-foreground">Nothing left to lift. Confirmed orders appear here.</p>}
          {board.orders.map((o) => (
            <Card key={o.id}>
              <CardHeader className="pb-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  {o.reference ?? "Order"} <Badge variant="outline">{o.productType}</Badge>
                </CardTitle>
                <CardDescription>
                  {L(o.remaining)} left of {L(o.ordered)}{o.depot ? ` · ${o.depot}` : ""}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {o.suggestions.length ? (
                  <ul className="space-y-2">
                    {o.suggestions.map((s, i) => {
                      const t = truckName.get(s.truckId)!;
                      return (
                        <li key={s.truckId} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-2 text-sm">
                          <div>
                            <span className="font-medium">{i === 0 ? "Best fit: " : ""}{t.name}</span>
                            <span className="text-muted-foreground"> · {L(t.capacity)}{t.transporter ? ` · ${t.transporter}` : ""}</span>
                            <div className="text-xs text-muted-foreground">{s.reasons.join(" · ")}</div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">No free truck with valid documents right now.</p>
                )}
                <Button asChild size="sm">
                  <Link href={`/admin/fleet/transports/new?orderId=${o.id}`}>Assign trucks</Link>
                </Button>
              </CardContent>
            </Card>
          ))}
        </section>

        <div className="space-y-6">
          <section aria-labelledby="on-road" className="space-y-3">
            <h2 id="on-road" className="text-sm font-medium text-muted-foreground">On the road</h2>
            {board.trips.length === 0 && <p className="text-sm text-muted-foreground">No trips in transit.</p>}
            <ul className="space-y-2">
              {board.trips.map((t) => (
                <li key={t.id}>
                  <Link href={`/admin/fleet/transports/${t.id}`} className="block rounded-md border p-2 text-sm hover:bg-muted/50">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium">{t.truck} → {t.destination}</span>
                      <span className="text-muted-foreground">{hoursSince(t.since, now)} h</span>
                    </div>
                    <div className="text-xs text-muted-foreground">{t.stage} · {L(t.litres)}{t.order ? ` · ${t.order}` : ""}</div>
                    <ClockLine clock={t.clock} />
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          <section aria-labelledby="blocked" className="space-y-3">
            <h2 id="blocked" className="text-sm font-medium text-muted-foreground">Can&apos;t dispatch</h2>
            {board.trucks.filter((t) => t.blockers.length).length === 0 && <p className="text-sm text-muted-foreground">Every truck&apos;s documents are valid.</p>}
            <ul className="space-y-2">
              {board.trucks.filter((t) => t.blockers.length).map((t) => (
                <li key={t.id} className="rounded-md border p-2 text-sm">
                  <span className="font-medium">{t.name}</span>
                  <div className="text-xs text-muted-foreground">
                    {t.blockers.map((b) => `${b.type.toLowerCase().replace(/_/g, " ")} expired ${b.expiresAt.toISOString().slice(0, 10)}`).join("; ")}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
