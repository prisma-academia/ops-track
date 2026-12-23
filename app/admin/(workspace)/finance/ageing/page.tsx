import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { readAgeing } from "@/lib/read-models/ageing";
import { formatDate, formatMoney } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { RefreshReadModel } from "@/components/finance/refresh-read-model";

export const metadata = { title: "Receivables & payables ageing" };

type Side = "RECEIVABLE" | "PAYABLE";
const BUCKETS = [
  { key: "current", label: "Not due" },
  { key: "days1to30", label: "1–30 days" },
  { key: "days31to60", label: "31–60 days" },
  { key: "days61to90", label: "61–90 days" },
  { key: "over90", label: "Over 90 days" },
] as const;

/** DM-008: who owes us and whom we owe, by age, from the party_ageing read model. */
export default async function AgeingPage({ searchParams }: { searchParams: Promise<{ side?: string }> }) {
  const actor = await requireTenantPage();
  const allowed = actor.isOwner || hasPermission(actor, PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key) || hasPermission(actor, PERMISSIONS.TENANT_FLEET_LEDGER_READ.key);
  if (!allowed) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Receivables & payables" />
        <p className="text-sm text-muted-foreground">You need profit report or ledger access to see this page.</p>
      </div>
    );
  }
  const params = await searchParams;
  const side: Side = params.side === "PAYABLE" ? "PAYABLE" : "RECEIVABLE";
  const data = await readAgeing(actor.tenantId);
  const rows = data.rows.filter((r) => r.side === side);
  const totals = data.totals[side];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Receivables & payables" action={<RefreshReadModel url="/api/tenant/ageing" done="Ageing updated." />} />
      <nav aria-label="Side" className="flex gap-2 text-sm">
        {(["RECEIVABLE", "PAYABLE"] as const).map((s) => (
          <Link
            key={s}
            href={`?side=${s}`}
            aria-current={s === side ? "page" : undefined}
            className={`rounded-md border px-3 py-1.5 ${s === side ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}
          >
            {s === "RECEIVABLE" ? `Owed to us (${formatMoney(data.totals.RECEIVABLE.total, { compact: true })})` : `We owe (${formatMoney(data.totals.PAYABLE.total, { compact: true })})`}
          </Link>
        ))}
      </nav>
      <p className="text-sm text-muted-foreground">
        {data.asOf ? <>As at {formatDate(data.asOf)}. </> : <>Not worked out yet: refresh to build it. </>}
        {side === "RECEIVABLE"
          ? "Client invoices by due date, client debt not yet invoiced (not due), and unpaid customer deliveries (due on delivery)."
          : "Supplier orders not yet paid (due at the order) and approved transporter settlements less payments, oldest first."}
      </p>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {BUCKETS.map((b) => (
          <div key={b.key} className="rounded-xl border bg-card p-3">
            <dt className="text-xs text-muted-foreground">{b.label}</dt>
            <dd className={`mt-1 text-lg font-semibold tabular-nums ${b.key === "over90" && totals.over90 > 0 ? "text-destructive" : ""}`}>{formatMoney(totals[b.key])}</dd>
          </div>
        ))}
        <div className="rounded-xl border bg-card p-3">
          <dt className="text-xs text-muted-foreground">Total ({totals.parties})</dt>
          <dd className="mt-1 text-lg font-semibold tabular-nums">{formatMoney(totals.total)}</dd>
        </div>
      </dl>

      {rows.length === 0 ? (
        <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">{side === "RECEIVABLE" ? "Nobody owes you anything on record." : "You don't owe anyone on record."}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="sr-only">{side === "RECEIVABLE" ? "Receivables" : "Payables"} by counterparty and age</caption>
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-3">Counterparty</th>
                {BUCKETS.map((b) => <th key={b.key} scope="col" className="p-3 text-right">{b.label}</th>)}
                <th scope="col" className="p-3 text-right">Total</th>
                <th scope="col" className="p-3 text-right">Oldest</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => (
                <tr key={`${r.partyType}:${r.partyId}`}>
                  <td className="p-3">
                    <p className="font-medium">{r.partyName}</p>
                    <p className="text-xs text-muted-foreground">{r.partyType}</p>
                  </td>
                  {BUCKETS.map((b) => <td key={b.key} className="p-3 text-right tabular-nums">{r[b.key] ? formatMoney(r[b.key]) : "—"}</td>)}
                  <td className="p-3 text-right font-medium tabular-nums">{formatMoney(r.total)}</td>
                  <td className="p-3 text-right tabular-nums">{r.oldestDays > 0 ? `${r.oldestDays} d` : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
