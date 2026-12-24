import { requireTransporterPage } from "@/lib/auth/transporter-guard";
import { portalOverview } from "@/lib/fleet/transporter-portal/portal";
import { tenantFormatter } from "@/lib/format/tenant";
import { PartnerShell } from "./_components/partner-shell";
import { Stat } from "./_components/stat";

export const metadata = { title: "Overview" };

const balanceHint = (n: number) => (n > 0 ? "Owed to you" : n < 0 ? "You owe this" : "Settled up");

/** FLT-012 (US-10.3): the transporter's home: what needs an answer, what is on the road, and the balance. */
export default async function PartnerHomePage() {
  const actor = await requireTransporterPage();
  const [o, f] = await Promise.all([portalOverview(actor), tenantFormatter(actor.tenantId)]);
  return (
    <PartnerShell actor={actor} title={o.transporter.name}>
      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Trip offers waiting" value={String(o.pendingOffers)} hint={o.pendingOffers ? "Answer before they expire" : "Nothing to answer"} href="/partner/offers" />
        <Stat label="Trips on the road" value={String(o.tripsOnTheRoad)} hint={`${o.tripsFinished30Days} finished in the last 30 days`} href="/partner/trips" />
        <Stat label="Settlements to check" value={String(o.settlementsAwaitingApproval)} hint={o.settlementsDisputed ? `${o.settlementsDisputed} disputed` : "Check the deductions before approval"} href="/partner/settlements" />
        <Stat label="Balance today" value={f.money(Math.abs(o.balance.balance))} hint={balanceHint(o.balance.balance)} href="/partner/statement" />
      </section>
      {o.trucksBlocked || o.driversBlocked ? (
        <section role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-100">
          <p className="font-medium">Some of your fleet can&apos;t be dispatched</p>
          <p className="mt-1">
            {o.trucksBlocked ? `${o.trucksBlocked} truck${o.trucksBlocked === 1 ? "" : "s"}` : ""}
            {o.trucksBlocked && o.driversBlocked ? " and " : ""}
            {o.driversBlocked ? `${o.driversBlocked} driver${o.driversBlocked === 1 ? "" : "s"}` : ""} {o.trucksBlocked + o.driversBlocked === 1 ? "has" : "have"} an expired licence, insurance or road-worthiness document. Send the renewed document to the dispatch team. See Trucks &amp; drivers.
          </p>
        </section>
      ) : null}
      <section className="rounded-xl border border-border bg-card p-4 text-sm">
        <h2 className="font-semibold">Totals so far</h2>
        <dl className="mt-2 grid gap-2 sm:grid-cols-3">
          <div><dt className="text-xs text-muted-foreground">Approved settlements</dt><dd className="tabular-nums">{f.money(o.balance.settled)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Paid to you</dt><dd className="tabular-nums">{f.money(o.balance.paid)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Balance</dt><dd className="tabular-nums">{f.money(o.balance.balance)}</dd></div>
        </dl>
      </section>
    </PartnerShell>
  );
}
