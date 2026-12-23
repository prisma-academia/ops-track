import { loadPortalPage } from "@/lib/client-portal/portal-context";
import { clientPayments } from "@/lib/client-portal/statement";
import { paymentInstructions } from "@/lib/finance/pay-instructions";
import { formatDateTime, formatMoney } from "@/lib/format";
import { PortalShell } from "../_components/portal-shell";

export const metadata = { title: "Payments" };

/**
 * COM-004: where to pay and what was recorded. D-06: the portal takes no
 * payments; the client pays the station, which records it.
 */
export default async function ClientPaymentsPage() {
  const { actor, tenant, timeZone, postpaid } = await loadPortalPage();
  const [{ payments, payTo }, pay] = await Promise.all([clientPayments(actor.tenantId, actor.clientId), paymentInstructions(actor.tenantId, actor.clientId)]);
  return (
    <PortalShell actor={actor} title={tenant.name} postpaid={postpaid}>
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">How to pay</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {postpaid
            ? `Pay ${tenant.name} by bank transfer or at the station and quote your invoice number.`
            : `Top up by bank transfer or at the station and quote your company name.`}{" "}
          {tenant.name} records the payment and it shows below. Payments are not taken in this portal.
        </p>
        {/* FIN-009: the client's transfer code lets the bank statement match the payment to this account. */}
        {pay.paymentCode ? (
          <p className="mt-2 text-sm">
            Your transfer code: <span className="font-mono font-semibold">{pay.paymentCode}</span>. Put it in the transfer narration{postpaid ? " (or the invoice number)" : ""} so the payment is matched to your account.
          </p>
        ) : null}
        {payTo.length ? (
          <ul className="mt-3 grid gap-3 sm:grid-cols-2">
            {payTo.map((a) => (
              <li key={`${a.bankName}-${a.accountNumber}`} className="rounded-lg border border-border p-3 text-sm">
                <p className="font-medium">{a.bankName}</p>
                <p className="font-mono tabular-nums">{a.accountNumber}</p>
                <p className="text-muted-foreground">{a.accountName}</p>
                <p className="mt-1 text-xs text-muted-foreground">For {a.stations.join(", ")}</p>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-sm text-muted-foreground">Ask {tenant.name} for their transfer details.</p>
        )}
      </section>
      <section className="rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Payments recorded</h2></header>
        <ul className="divide-y divide-border text-sm">
          {payments.length === 0 ? <li className="px-4 py-8 text-center text-muted-foreground">No payments recorded yet.</li> : null}
          {payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-2">
              <span><span className="font-medium">{p.label}</span> <span className="text-muted-foreground">· {formatDateTime(p.at, timeZone)}{p.reference ? ` · ${p.reference}` : ""}</span></span>
              <span className="tabular-nums">{formatMoney(p.amount)}</span>
            </li>
          ))}
        </ul>
      </section>
    </PortalShell>
  );
}
