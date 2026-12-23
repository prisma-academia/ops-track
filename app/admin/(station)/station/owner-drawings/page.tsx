import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { drawingsTotal, listOwnerDrawings } from "@/lib/ledger/owner-drawings";
import { getTenantPolicy } from "@/lib/tenant/policy";
import { businessDateOf } from "@/lib/shared/time";
import { formatMoney } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { EmptyState } from "@/components/ds";
import { OwnerDrawingForm, VoidDrawingButton } from "./drawing-form";

export const metadata = { title: "Owner drawings" };

/** FIN-004 (L11): money the owner takes out. Its own journal type, never an expense, never in the P&L. */
export default async function OwnerDrawingsPage() {
  const actor = await requireTenantPage();
  if (!actor.isOwner) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Owner drawings" />
        <p className="text-sm text-muted-foreground">Only the business owner can record or see owner drawings.</p>
      </div>
    );
  }
  const policy = await getTenantPolicy(actor.tenantId);
  const today = businessDateOf(new Date(), policy.timezone);
  const [drawings, stations, banks] = await Promise.all([
    listOwnerDrawings(actor.tenantId, { take: 200 }),
    prisma.station.findMany({ where: { tenantId: actor.tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.bankAccount.findMany({ where: { tenantId: actor.tenantId }, select: { id: true, bankName: true, accountNumber: true }, orderBy: { bankName: "asc" } }),
  ]);
  const stationName = new Map(stations.map((s) => [s.id, s.name]));
  const thisMonth = drawings.filter((d) => d.businessDate.startsWith(today.slice(0, 7)));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Owner drawings" />
      <p className="text-sm text-muted-foreground">
        Money you take out of the business for yourself. It isn&apos;t an expense, so it doesn&apos;t reduce profit; it is posted to owner drawings in the books (equity). A wrong entry is voided with a reason, which posts a reversal.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">Drawn this month</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(drawingsTotal(thisMonth))}</p>
        </div>
        <div className="rounded-xl border bg-card p-4">
          <p className="text-xs text-muted-foreground">Drawn in the last {drawings.length} entries</p>
          <p className="mt-1 text-2xl font-semibold tabular-nums">{formatMoney(drawingsTotal(drawings))}</p>
        </div>
      </div>

      <OwnerDrawingForm today={today} stations={stations} banks={banks.map((b) => ({ id: b.id, label: `${b.bankName} ····${b.accountNumber.slice(-4)}` }))} />

      {drawings.length ? (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <caption className="px-4 py-3 text-left font-medium">Drawings</caption>
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="p-3">Date</th>
                <th scope="col" className="p-3">Journal</th>
                <th scope="col" className="p-3">For</th>
                <th scope="col" className="p-3">From</th>
                <th scope="col" className="p-3 text-right">Amount</th>
                <th scope="col" className="p-3"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {drawings.map((d) => (
                <tr key={d.id} className={d.voided ? "text-muted-foreground" : undefined}>
                  <td className="p-3 tabular-nums whitespace-nowrap">{d.businessDate}</td>
                  <td className="p-3 tabular-nums">#{d.number}</td>
                  <td className="p-3">
                    {d.memo ?? d.description}
                    {d.voided ? <span className="block text-xs">Voided {d.voided.businessDate} (#{d.voided.journalNumber}): {d.voided.reason}</span> : null}
                  </td>
                  <td className="p-3">{d.paidFrom === "cash" ? `Cash${d.stationId ? `, ${stationName.get(d.stationId) ?? "station"}` : ""}` : "Bank"}</td>
                  <td className={d.voided ? "p-3 text-right tabular-nums line-through" : "p-3 text-right tabular-nums"}>{formatMoney(d.amount)}</td>
                  <td className="p-3 text-right">{d.voided ? null : <VoidDrawingButton id={d.id} number={d.number} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState title="No drawings recorded" description="Record money you take out of the business here, not as an expense." />
      )}
    </div>
  );
}
