import Link from "next/link";
import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { transporterCan } from "@/lib/auth/transporter-actor";
import { portalSettlements } from "@/lib/fleet/transporter-portal/portal";
import { tenantFormatter } from "@/lib/format/tenant";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { PartnerShell } from "../_components/partner-shell";
import { DisputeButton } from "./dispute-button";

export const metadata = { title: "Settlements" };

const STATUS_LABEL: Record<string, string> = { COMPUTED: "Waiting for approval", APPROVED: "Approved", DISPUTED: "Disputed" };

/** FLT-012 (US-10.3): each trip's fee, every deduction with its cause, and a way to dispute before approval. */
export default async function PartnerSettlementsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await requireTransporterPage();
  const [r, f] = await Promise.all([portalSettlements(actor, { page: Number(sp.page) || 1 }), tenantFormatter(actor.tenantId)]);
  const canDispute = transporterCan(actor, "disputes");
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  return (
    <PartnerShell actor={actor} title="Settlements">
      <p className="text-sm text-muted-foreground">A settlement is worked out when a trip finishes. Check it while it is waiting for approval: once approved it is final and goes on your statement.</p>
      {r.settlements.length === 0 ? <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No settlements yet.</p> : null}
      {r.settlements.map((s) => {
        const trip = `${s.trip.truck ? `${s.trip.truck}, ` : ""}${f.litres(s.trip.litersCarried, 0)} to ${s.trip.destination}`;
        return (
          <article key={s.id} className="rounded-xl border border-border bg-card p-4">
            <header className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="font-semibold">Trip to {s.trip.destination}</p>
                <p className="text-xs text-muted-foreground">{trip}{s.trip.finishedAt ? ` · finished ${f.date(s.trip.finishedAt)}` : ""} · worked out {f.date(s.computedAt)}{s.approvedAt ? ` · approved ${f.date(s.approvedAt)}` : ""}</p>
              </div>
              <div className="text-right">
                <Badge variant="outline">{STATUS_LABEL[s.status] ?? s.status}</Badge>
                <p className="mt-1 text-lg font-semibold tabular-nums">{f.money(s.net)}</p>
                {s.net < 0 ? <p className="text-xs text-destructive">Deductions are more than the fee: you owe this</p> : null}
              </div>
            </header>
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground">Fee</h3>
                <ul className="mt-1 grid gap-0.5 text-sm">
                  {s.grossLines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.label}</span><span className="tabular-nums">{f.money(l.amount)}</span></li>)}
                  <li className="flex justify-between gap-3 border-t border-border pt-1 font-medium"><span>Total fee</span><span className="tabular-nums">{f.money(s.gross)}</span></li>
                </ul>
              </div>
              <div>
                <h3 className="text-xs font-semibold text-muted-foreground">Deductions</h3>
                <ul className="mt-1 grid gap-0.5 text-sm">
                  {s.deductionLines.length === 0 ? <li className="text-muted-foreground">None</li> : null}
                  {s.deductionLines.map((l, i) => <li key={i} className="flex justify-between gap-3"><span>{l.label}{l.basis ? <span className="text-xs text-muted-foreground"> · {l.basis}</span> : null}</span><span className="tabular-nums">{f.money(l.amount)}</span></li>)}
                  <li className="flex justify-between gap-3 border-t border-border pt-1 font-medium"><span>Total deductions</span><span className="tabular-nums">{f.money(s.deductions)}</span></li>
                </ul>
              </div>
            </div>
            {s.status === "DISPUTED" ? <p className="mt-3 rounded-md bg-muted p-2 text-sm">Disputed{s.disputedAt ? ` ${f.date(s.disputedAt)}` : ""}{s.disputedByYou ? " by your company" : ""}: {s.disputeReason}</p> : null}
            {s.canDispute && canDispute ? <div className="mt-3"><DisputeButton settlementId={s.id} trip={`the trip to ${s.trip.destination}`} /></div> : null}
          </article>
        );
      })}
      {pages > 1 ? (
        <nav aria-label="Pages" className="flex items-center justify-between text-sm">
          <span className="text-muted-foreground">Page {r.page} of {pages}</span>
          <span className="flex gap-2">
            {r.page > 1 ? <Button asChild size="sm" variant="outline"><Link href={`/partner/settlements?page=${r.page - 1}`}>Previous</Link></Button> : null}
            {r.page < pages ? <Button asChild size="sm" variant="outline"><Link href={`/partner/settlements?page=${r.page + 1}`}>Next</Link></Button> : null}
          </span>
        </nav>
      ) : null}
    </PartnerShell>
  );
}
