import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { feeVarianceReport, feeVarianceStatus } from "@/lib/ledger/fee-variance";
import { cutoverStatus } from "@/lib/ledger/cutover";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { addDays, businessDateOf, type BusinessDate } from "@/lib/shared/time";
import { formatDate, formatMoney } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { FeeVarianceSignOff } from "./sign-off";

export const metadata = { title: "Transporter fee variance" };

const ROW_LIMIT = 500;

/** DM-009 (`09` §8): recompute every finished trip's fee with the one formula; finance signs the differences off before cut-over. */
export default async function FeeVariancePage({ searchParams }: { searchParams: Promise<{ asOf?: string }> }) {
  const actor = await requireTenantPage();
  if (!actor.isOwner) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Transporter fee variance" />
        <p className="text-sm text-muted-foreground">Only the business owner can review and sign off this report.</p>
      </div>
    );
  }
  const policy = await getTenantPolicy(actor.tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const params = await searchParams;
  const defaultAsOf = addDays(`${today.slice(0, 7)}-01` as BusinessDate, -1);
  const asOf = (params.asOf && /^\d{4}-\d{2}-\d{2}$/.test(params.asOf) && params.asOf <= today ? params.asOf : defaultAsOf) as BusinessDate;
  const [report, cutover] = await Promise.all([feeVarianceReport(actor.tenantId, asOf), cutoverStatus(actor.tenantId)]);
  const status = await feeVarianceStatus(actor.tenantId, report);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Transporter fee variance" backHref="/admin/station/opening-balances" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Every completed trip&apos;s transporter fee is worked out again with today&apos;s settlement formula and compared with what is on record (the approved settlement, or the fee stored on older trips) and with what was paid. Review the differences, decide how each will be handled, and sign the report off. Opening balances can&apos;t be posted while there are differences nobody has signed off.
      </p>

      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Trips started up to</span>
          <input type="date" name="asOf" defaultValue={asOf} max={today} className="h-9 rounded-md border bg-background px-3" />
        </label>
        <button type="submit" className="h-9 rounded-md border bg-background px-3 text-sm hover:bg-muted">Recalculate</button>
        {/* DM-009: the report as a file for the accountant. */}
        <a href={`/api/tenant/ledger/fee-variance/export?asOf=${asOf}&format=xlsx`} className="self-center text-sm text-muted-foreground underline-offset-2 hover:underline">Download (Excel)</a>
        <a href={`/api/tenant/ledger/fee-variance/export?asOf=${asOf}`} className="self-center text-sm text-muted-foreground underline-offset-2 hover:underline">CSV</a>
      </form>

      {cutover.cutoverDate ? (
        <p role="status" className="rounded-xl border bg-card p-4 text-sm">Opening balances were posted at {formatDate(cutover.cutoverDate)}. This report is kept for the record.</p>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Trips checked</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{report.tripsChecked}</dd></div>
        <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Trips that differ</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{report.rows.length}</dd></div>
        <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Net difference (formula − record)</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{formatMoney(report.totals.variance)}</dd></div>
        <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Paid above the formula</dt><dd className={`mt-1 text-lg font-semibold tabular-nums ${report.totals.overpaid > 0 ? "text-destructive" : ""}`}>{formatMoney(report.totals.overpaid)}</dd></div>
      </dl>

      <section aria-labelledby="signoff" className="flex flex-col gap-2">
        <h2 id="signoff" className="text-base font-semibold">Sign-off</h2>
        {!status.required ? (
          <p className="text-sm text-muted-foreground">Every trip agrees with its record. No sign-off is needed.</p>
        ) : status.current && status.latest ? (
          <p role="status" className="text-sm">Signed off by {status.latest.signedBy ?? "the owner"} on {formatDate(status.latest.signedAt)}{status.latest.note ? `: “${status.latest.note}”` : "."}</p>
        ) : (
          <>
            {status.latest?.stale ? <p className="text-sm text-destructive">The trips changed after the last sign-off ({formatDate(status.latest.signedAt)}). Review and sign again.</p> : null}
            {!cutover.cutoverDate ? <FeeVarianceSignOff asOf={asOf} fingerprint={report.fingerprint} rows={report.rows.length} /> : null}
          </>
        )}
      </section>

      {report.byTransporter.length ? (
        <section aria-labelledby="by-transporter" className="flex flex-col gap-2">
          <h2 id="by-transporter" className="text-base font-semibold">By transporter</h2>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th scope="col" className="p-3">Transporter</th><th scope="col" className="p-3 text-right">Trips</th><th scope="col" className="p-3 text-right">Difference</th><th scope="col" className="p-3 text-right">Paid above formula</th></tr>
              </thead>
              <tbody className="divide-y">
                {report.byTransporter.map((t) => (
                  <tr key={t.transporterId ?? t.transporter}><td className="p-3">{t.transporter}</td><td className="p-3 text-right tabular-nums">{t.trips}</td><td className="p-3 text-right tabular-nums">{formatMoney(t.variance)}</td><td className="p-3 text-right tabular-nums">{t.overpaid ? formatMoney(t.overpaid) : "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {report.rows.length ? (
        <section aria-labelledby="trips" className="flex flex-col gap-2">
          <h2 id="trips" className="text-base font-semibold">Trips{report.rows.length > ROW_LIMIT ? ` (largest ${ROW_LIMIT} of ${report.rows.length})` : ""}</h2>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">Trips whose recomputed fee differs from the record</caption>
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="p-3">Trip</th>
                  <th scope="col" className="p-3 text-right">Gross</th>
                  <th scope="col" className="p-3 text-right">Deductions</th>
                  <th scope="col" className="p-3 text-right">Net (formula)</th>
                  <th scope="col" className="p-3 text-right">On record</th>
                  <th scope="col" className="p-3 text-right">Paid</th>
                  <th scope="col" className="p-3 text-right">Difference</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {report.rows.slice(0, ROW_LIMIT).map((r) => (
                  <tr key={r.tripId}>
                    <td className="p-3">
                      <Link href={`/admin/fleet/transports/${r.tripId}`} className="font-medium underline-offset-2 hover:underline">{r.transporter} → {r.destination}</Link>
                      <p className="text-xs text-muted-foreground">{formatDate(r.date)} · {r.litres.toLocaleString("en-NG")} L</p>
                    </td>
                    <td className="p-3 text-right tabular-nums">{formatMoney(r.gross)}</td>
                    <td className="p-3 text-right tabular-nums">{formatMoney(r.deductions)}</td>
                    <td className="p-3 text-right tabular-nums">{formatMoney(r.net)}</td>
                    <td className="p-3 text-right tabular-nums">{r.recorded === null ? "—" : formatMoney(r.recorded)}<span className="block text-xs text-muted-foreground">{r.recordedFrom === "settlement" ? "approved settlement" : r.recordedFrom === "legacy" ? "stored on trip" : "no record"}</span></td>
                    <td className="p-3 text-right tabular-nums">{formatMoney(r.paid)}{r.overpaid ? <span className="block text-xs text-destructive">{formatMoney(r.overpaid)} above formula</span> : null}</td>
                    <td className={`p-3 text-right font-medium tabular-nums ${r.variance ? "" : "text-muted-foreground"}`}>{formatMoney(r.variance)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
