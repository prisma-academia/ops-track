import Link from "next/link";
import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { parseTripStatus, portalTrips } from "@/lib/fleet/transporter-portal/portal";
import { tenantFormatter } from "@/lib/format/tenant";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PartnerShell } from "../_components/partner-shell";

export const metadata = { title: "Trips" };

const STATUS_LABEL: Record<string, string> = { IN_TRANSIT: "On the road", COMPLETED: "Completed", LOSS: "Closed as loss", CANCELLED: "Cancelled" };
const SETTLEMENT_LABEL: Record<string, string> = { COMPUTED: "Waiting for approval", APPROVED: "Approved", DISPUTED: "Disputed" };
const FILTERS = [{ value: "", label: "All" }, { value: "IN_TRANSIT", label: "On the road" }, { value: "COMPLETED", label: "Completed" }, { value: "LOSS", label: "Loss" }, { value: "CANCELLED", label: "Cancelled" }];

function stage(t: { status: string; loadedAt: string | null; departedAt: string | null; arrivedAt: string | null }) {
  if (t.status !== "IN_TRANSIT") return null;
  return t.arrivedAt ? "Arrived" : t.departedAt ? "Departed" : t.loadedAt ? "Loaded" : "Dispatched";
}

/** FLT-012 (US-10.3): the transporter's trips with their stage and settlement. */
export default async function PartnerTripsPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const sp = await searchParams;
  const actor = await requireTransporterPage();
  const status = parseTripStatus(sp.status);
  const [r, f] = await Promise.all([portalTrips(actor, { status, page: Number(sp.page) || 1 }), tenantFormatter(actor.tenantId)]);
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  const q = (page: number) => `/partner/trips?${new URLSearchParams({ ...(status ? { status } : {}), page: String(page) }).toString()}`;
  return (
    <PartnerShell actor={actor} title="Trips">
      <nav aria-label="Filter trips" className="flex flex-wrap gap-2">
        {FILTERS.map((x) => (
          <Button key={x.value} asChild size="sm" variant={(status ?? "") === x.value ? "default" : "outline"}>
            <Link href={x.value ? `/partner/trips?status=${x.value}` : "/partner/trips"}>{x.label}</Link>
          </Button>
        ))}
      </nav>
      <section className="rounded-xl border border-border bg-card">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="px-4 py-2">Dispatched</th><th className="px-4 py-2">Trip</th><th className="px-4 py-2">Truck · driver</th><th className="px-4 py-2 text-right">Litres</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Settlement</th></tr>
            </thead>
            <tbody className="divide-y divide-border">
              {r.trips.length === 0 ? <tr><td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">No trips here yet.</td></tr> : null}
              {r.trips.map((t) => (
                <tr key={t.id}>
                  <td className="px-4 py-2 whitespace-nowrap">{f.date(t.dispatchedAt)}</td>
                  <td className="px-4 py-2"><p className="font-medium"><Link className="underline-offset-2 hover:underline" href={`/partner/trips/${t.id}`}>To {t.destination}</Link></p><p className="text-xs text-muted-foreground">{t.product ?? "Product"} · {f.money(t.ratePerLiter)} per litre{t.drops ? ` · ${t.drops} drop${t.drops === 1 ? "" : "s"}` : ""}</p></td>
                  <td className="px-4 py-2">{t.truck ?? "—"}<p className="text-xs text-muted-foreground">{t.driver ?? "—"}</p></td>
                  <td className="px-4 py-2 text-right tabular-nums">{f.litres(t.litersCarried, 0)}{t.litersDelivered != null ? <p className="text-xs text-muted-foreground">{f.litres(t.litersDelivered, 0)} delivered</p> : null}</td>
                  <td className="px-4 py-2"><Badge variant="outline">{STATUS_LABEL[t.status] ?? t.status}</Badge>{stage(t) ? <p className="text-xs text-muted-foreground">{stage(t)}</p> : t.finishedAt ? <p className="text-xs text-muted-foreground">{f.date(t.finishedAt)}</p> : null}</td>
                  <td className="px-4 py-2">{t.settlement ? <Link className="underline-offset-2 hover:underline" href="/partner/settlements">{SETTLEMENT_LABEL[t.settlement.status] ?? t.settlement.status} · {f.money(t.settlement.net)}</Link> : <span className="text-muted-foreground">Not yet</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pages > 1 ? (
          <footer className="flex items-center justify-between border-t border-border px-4 py-3 text-sm">
            <span className="text-muted-foreground">Page {r.page} of {pages}</span>
            <span className="flex gap-2">
              {r.page > 1 ? <Button asChild size="sm" variant="outline"><Link href={q(r.page - 1)}>Previous</Link></Button> : null}
              {r.page < pages ? <Button asChild size="sm" variant="outline"><Link href={q(r.page + 1)}>Next</Link></Button> : null}
            </span>
          </footer>
        ) : null}
      </section>
    </PartnerShell>
  );
}
