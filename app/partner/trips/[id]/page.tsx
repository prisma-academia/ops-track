import Link from "next/link";
import { notFound } from "next/navigation";
import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { DomainError } from "@/lib/api/domain-error";
import { portalTrip } from "@/lib/fleet/transporter-portal/portal";
import { tenantFormatter } from "@/lib/format/tenant";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PartnerShell } from "../../_components/partner-shell";

export const metadata = { title: "Trip" };

const STATUS_LABEL: Record<string, string> = { IN_TRANSIT: "On the road", COMPLETED: "Completed", LOSS: "Closed as loss", CANCELLED: "Cancelled" };
const SETTLEMENT_LABEL: Record<string, string> = { COMPUTED: "Waiting for approval", APPROVED: "Approved", DISPUTED: "Disputed" };
const STAGE_LABEL: Record<string, string> = { AT_DEPOT: "At the depot", LOADED: "Loaded", DEPARTED: "Departed", ARRIVED: "Arrived" };
const INCIDENT_LABEL: Record<string, string> = { BREAKDOWN: "Breakdown", ACCIDENT: "Accident", ROBBERY: "Robbery", DIVERSION: "Diversion", SPILL: "Spill", OTHER: "Other" };
const INCIDENT_STATUS: Record<string, string> = { OPEN: "Open", RESOLVED: "Resolved", TOTAL_LOSS: "Total loss" };

async function load(actor: Awaited<ReturnType<typeof requireTransporterPage>>, id: string) {
  try {
    return await portalTrip(actor, id);
  } catch (e) {
    if (e instanceof DomainError && e.status === 404) notFound();
    throw e;
  }
}

/** FLT-012 follow-up: one trip in the transporter portal: timeline, driver check-ins, drops, proofs of delivery, incidents, settlement. */
export default async function PartnerTripPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireTransporterPage();
  const [t, f] = await Promise.all([load(actor, id), tenantFormatter(actor.tenantId)]);

  return (
    <PartnerShell actor={actor} title="Trip">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t.origin ? `${t.origin} to ${t.destination}` : `To ${t.destination}`}</h2>
          <p className="text-sm text-muted-foreground">
            {t.product ?? "Product"} · {f.litres(t.litersCarried, 0)} · {f.money(t.ratePerLiter)} per litre · {t.truck ?? "No truck"}{t.driver ? ` · ${t.driver.name}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="outline">{STATUS_LABEL[t.status] ?? t.status}</Badge>
          <Button asChild size="sm" variant="ghost"><Link href="/partner/trips">All trips</Link></Button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section aria-labelledby="timeline" className="rounded-xl border border-border bg-card p-4 lg:col-span-1">
          <h3 id="timeline" className="text-sm font-medium">Timeline</h3>
          <ol className="mt-3 space-y-2 text-sm">
            {t.timeline.map((s) => (
              <li key={s.key} className="flex justify-between gap-3">
                <span className={s.at ? "" : "text-muted-foreground"}>{s.label}</span>
                <span className="tabular-nums text-muted-foreground">{s.at ? f.dateTime(s.at) : "Not yet"}</span>
              </li>
            ))}
          </ol>
          <h3 className="mt-5 text-sm font-medium">Driver check-ins</h3>
          {t.checkIns.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">None yet.</p> : null}
          <ul className="mt-2 space-y-2 text-sm">
            {t.checkIns.map((c) => (
              <li key={c.id} className="rounded-md border border-border p-2">
                <div className="flex justify-between gap-2">
                  <span className="font-medium">{STAGE_LABEL[c.stage] ?? c.stage}</span>
                  <span className="tabular-nums text-muted-foreground">{f.dateTime(c.at)}</span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {[c.sentLater ? "sent later (no signal)" : null, c.loadingTicket ? `ticket ${c.loadingTicket}` : null, c.seals.length ? `seals ${c.seals.join(", ")}` : null, c.note].filter(Boolean).join(" · ") || null}
                  {c.location ? (
                    <>
                      {" "}
                      <a className="underline underline-offset-2" href={`https://www.openstreetmap.org/?mlat=${c.location.lat}&mlon=${c.location.lng}#map=15/${c.location.lat}/${c.location.lng}`} target="_blank" rel="noreferrer">Map</a>
                    </>
                  ) : null}
                </p>
              </li>
            ))}
          </ul>
        </section>

        <div className="space-y-6 lg:col-span-2">
          <section aria-labelledby="drops" className="rounded-xl border border-border bg-card p-4">
            <h3 id="drops" className="text-sm font-medium">Drops</h3>
            {t.drops.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">No drops recorded yet.</p>
            ) : (
              <div className="mt-2 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr><th className="py-2">Drop</th><th className="py-2">Recorded</th><th className="py-2 text-right">Sent</th><th className="py-2 text-right">Received</th><th className="py-2 text-right">Returned</th></tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {t.drops.map((d) => (
                      <tr key={d.no}>
                        <td className="py-1.5">#{d.no} · {d.kind}</td>
                        <td className="py-1.5">{f.date(d.at)}</td>
                        <td className="py-1.5 text-right tabular-nums">{f.litres(d.litersDespatched, 0)}</td>
                        <td className="py-1.5 text-right tabular-nums">{d.litersReceived == null ? "—" : f.litres(d.litersReceived, 0)}</td>
                        <td className="py-1.5 text-right tabular-nums">{d.litersReturned ? f.litres(d.litersReturned, 0) : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {t.litersLost > 0 ? <p className="mt-2 text-xs text-muted-foreground">Logged loss on this trip: {f.litres(t.litersLost, 0)}</p> : null}
          </section>

          <section aria-labelledby="pods" className="rounded-xl border border-border bg-card p-4">
            <h3 id="pods" className="text-sm font-medium">Proofs of delivery</h3>
            {t.proofs.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">None yet. The driver takes them from the trip link.</p> : null}
            <ul className="mt-2 grid gap-3 sm:grid-cols-2">
              {t.proofs.map((p) => (
                <li key={p.id} className="rounded-md border border-border p-3 text-sm">
                  <p className="font-medium">{p.receiverName}{p.dropNo ? <span className="text-muted-foreground"> · drop #{p.dropNo}</span> : null}</p>
                  <p className="text-xs text-muted-foreground">{f.dateTime(p.at)}{p.litresReceived != null ? ` · ${f.litres(p.litresReceived, 0)} received` : ""}</p>
                  {p.note ? <p className="mt-1 text-xs">{p.note}</p> : null}
                  {/* eslint-disable-next-line @next/next/no-img-element -- a stored data URL, not a remote image */}
                  {p.signature ? <img src={p.signature} alt={`Signature of ${p.receiverName}`} className="mt-2 h-20 w-auto rounded border border-border bg-white" /> : null}
                </li>
              ))}
            </ul>
          </section>

          {t.incidents.length ? (
            <section aria-labelledby="incidents" className="rounded-xl border border-border bg-card p-4">
              <h3 id="incidents" className="text-sm font-medium">Incidents</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {t.incidents.map((x) => (
                  <li key={x.id} className="rounded-md border border-border p-2">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="font-medium">{INCIDENT_LABEL[x.type] ?? x.type}{x.location ? ` · ${x.location}` : ""}</span>
                      <Badge variant="outline">{INCIDENT_STATUS[x.status] ?? x.status}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{f.dateTime(x.occurredAt)}{x.litresLost ? ` · ${f.litres(x.litresLost, 0)} lost` : ""}</p>
                    <p className="mt-1 text-xs">{x.description}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <section aria-labelledby="settlement" className="rounded-xl border border-border bg-card p-4">
            <h3 id="settlement" className="text-sm font-medium">Settlement</h3>
            {t.settlement ? (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-3 text-sm">
                <p>
                  {SETTLEMENT_LABEL[t.settlement.status] ?? t.settlement.status}: fee {f.money(t.settlement.gross)}, deductions {f.money(t.settlement.deductions)}, <span className="font-medium">net {f.money(t.settlement.net)}</span>
                </p>
                <Button asChild size="sm" variant="outline"><Link href="/partner/settlements">See the lines</Link></Button>
              </div>
            ) : (
              <p className="mt-2 text-sm text-muted-foreground">Not prepared yet. Settlements are prepared once the trip is finished.</p>
            )}
          </section>
        </div>
      </div>
    </PartnerShell>
  );
}
