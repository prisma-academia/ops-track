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
const DISPUTE_LABEL: Record<string, string> = { OPEN: "Waiting for the company", ACCEPTED: "Accepted", REJECTED: "Not accepted" };

/** FLT-012 (US-10.3): each trip's fee, every deduction with its cause, and a way to dispute it (Q20: after approval too). */
export default async function PartnerSettlementsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const sp = await searchParams;
  const actor = await requireTransporterPage();
  const [r, f] = await Promise.all([portalSettlements(actor, { page: Number(sp.page) || 1 }), tenantFormatter(actor.tenantId)]);
  const canDispute = transporterCan(actor, "disputes");
  const pages = Math.max(1, Math.ceil(r.total / r.pageSize));
  return (
    <PartnerShell actor={actor} title="Settlements">
      <p className="text-sm text-muted-foreground">A settlement is worked out when a trip finishes. Check it while it is waiting for approval: once approved it goes on your statement. You can still dispute an approved settlement; if the company agrees, the correction is added to your next statement.</p>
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
            {s.disputes.length ? (
              <ul className="mt-3 grid gap-2 text-sm">
                {s.disputes.map((d) => (
                  <li key={d.id} className="rounded-md bg-muted p-2">
                    <p><span className="font-medium">Dispute after approval</span> · {f.date(d.raisedAt)} · <Badge variant="outline">{DISPUTE_LABEL[d.status] ?? d.status}</Badge></p>
                    <p className="text-muted-foreground">{d.reason}</p>
                    {d.status !== "OPEN" && d.decisionNote ? <p>Company: {d.decisionNote}</p> : null}
                    {d.status === "ACCEPTED" && d.adjustment !== null ? <p className="tabular-nums">Adjustment on your statement{d.decidedAt ? ` (${f.date(d.decidedAt)})` : ""}: {f.money(d.adjustment)}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {s.canDispute && canDispute ? <div className="mt-3"><DisputeButton settlementId={s.id} trip={`the trip to ${s.trip.destination}`} approved={s.status === "APPROVED"} /></div> : null}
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
