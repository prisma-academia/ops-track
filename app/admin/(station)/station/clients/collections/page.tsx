import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS, hasPermission } from "@/lib/auth/permissions";
import { formatDate, formatMoney } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { REMINDER_DAYS, collectionStage, daysPastDue, type CollectionStage } from "@/lib/commercial/dunning-rules";
import { REMINDER_COOLDOWN_HOURS } from "@/lib/finance/reminders";
import { clientName } from "../invoices/labels";
import { RemindButton } from "./remind-button";
import { notesForClients } from "@/lib/finance/collection-notes";
import { AddCollectionNote, CollectionsLogList } from "./collections-log";

export const metadata = { title: "Collections" };

const STAGE_LABEL: Record<CollectionStage, string> = { due: "Not yet due", overdue: "Overdue", hold: "Hold due", final: "Final reminder sent" };

/**
 * FIN-003 (W6): the collections worklist. Every postpaid client with an
 * unpaid issued invoice, most overdue first, with what is owed, how far
 * dunning has gone and whether credit is on hold. Payments and holds are
 * handled on the client's page.
 */
export default async function CollectionsPage() {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_CLIENTS_READ.key, "STATION");
  const now = new Date();
  // FIN-003: "Remind" for client managers, once a day per invoice.
  const canRemind = hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key);
  const remindAfter = now.getTime() - REMINDER_COOLDOWN_HOURS * 3_600_000;
  const open = await prisma.clientInvoice.findMany({
    where: { tenantId: actor.tenantId, status: { in: ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE"] } },
    select: {
      id: true, invoiceNumber: true, dueAt: true, totalAmount: true, amountPaid: true, remindersSent: true, lastReminderAt: true, status: true,
      client: { select: { id: true, companyName: true, firstName: true, lastName: true, phone: true, email: true, creditHoldAt: true, creditHoldSource: true, holdAfterDays: true, depositBalance: true } },
    },
    orderBy: { dueAt: "asc" },
    take: 2_000,
  });

  type Row = (typeof open)[number] & { owed: number; days: number | null };
  const byClient = new Map<string, { client: Row["client"]; invoices: Row[]; owed: number; overdue: number; worstDays: number | null }>();
  for (const inv of open) {
    const owed = Math.round((Number(inv.totalAmount) - Number(inv.amountPaid)) * 100) / 100;
    if (owed <= 0) continue;
    const days = inv.dueAt ? daysPastDue(inv.dueAt, now) : null;
    const g = byClient.get(inv.client.id) ?? { client: inv.client, invoices: [], owed: 0, overdue: 0, worstDays: null };
    g.invoices.push({ ...inv, owed, days });
    g.owed += owed;
    if (days !== null && days >= 1) g.overdue += owed;
    if (days !== null && (g.worstDays === null || days > g.worstDays)) g.worstDays = days;
    byClient.set(inv.client.id, g);
  }
  const groups = [...byClient.values()].sort((a, b) => (b.worstDays ?? -1e9) - (a.worstDays ?? -1e9) || b.owed - a.owed);
  const totalOwed = groups.reduce((s, g) => s + g.owed, 0);
  const totalOverdue = groups.reduce((s, g) => s + g.overdue, 0);
  const onHold = groups.filter((g) => g.client.creditHoldAt).length;
  // FIN-003: the latest calls, visits and promises per client.
  const notes = await notesForClients(actor.tenantId, groups.map((g) => g.client.id));
  const brokenPromises = [...notes.values()].filter((list) => list[0]?.promiseStatus === "BROKEN").length;

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold">Collections</h1>
        <p className="text-sm text-muted-foreground">
          Postpaid clients with unpaid invoices, most overdue first. Reminders go by email {REMINDER_DAYS.join(", ")} days after the due date; credit goes on hold after each client&apos;s hold days.
        </p>
      </div>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Owed on invoices" value={formatMoney(totalOwed)} />
        <Stat label="Overdue" value={formatMoney(totalOverdue)} tone={totalOverdue > 0 ? "bad" : undefined} />
        <Stat label="Clients owing" value={String(groups.length)} />
        <Stat label="On credit hold" value={String(onHold)} tone={onHold > 0 ? "bad" : undefined} />
      </dl>
      {brokenPromises > 0 ? <p className="text-sm text-destructive">{brokenPromises} client{brokenPromises === 1 ? "'s" : "s'"} latest promise to pay was broken. Follow up today.</p> : null}
      {groups.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">Nothing to collect. Every issued invoice is paid.</p>
      ) : (
        <div className="flex flex-col gap-3">
          {groups.map((g) => (
            <section key={g.client.id} className="rounded-xl border border-border">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
                <div>
                  <Link href={`/admin/station/clients/${g.client.id}`} className="font-medium hover:underline">{clientName(g.client)}</Link>
                  <p className="text-xs text-muted-foreground">{[g.client.phone, g.client.email].filter(Boolean).join(" · ")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  {g.client.creditHoldAt ? (
                    <Badge variant="outline" className="border-destructive/40 text-destructive">On hold{g.client.creditHoldSource === "MANUAL" ? " (manual)" : ""}</Badge>
                  ) : null}
                  {Number(g.client.depositBalance) > 0 ? <Badge variant="outline">Credit {formatMoney(g.client.depositBalance.toString())}</Badge> : null}
                  <span className="tabular-nums font-semibold">{formatMoney(g.owed)}</span>
                  {canRemind ? <AddCollectionNote clientId={g.client.id} clientName={clientName(g.client)} invoices={g.invoices.map((i) => ({ id: i.id, number: i.invoiceNumber }))} owed={Math.round(g.owed * 100) / 100} /> : null}
                  <Link href={`/admin/station/clients/${g.client.id}`} className="text-sm text-primary hover:underline">Record payment</Link>
                </div>
              </header>
              <CollectionsLogList notes={notes.get(g.client.id) ?? []} canWrite={canRemind} />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr><th className="px-4 py-2">Invoice</th><th className="px-4 py-2">Due</th><th className="px-4 py-2">Days late</th><th className="px-4 py-2">Stage</th><th className="px-4 py-2">Reminders</th><th className="px-4 py-2 text-right">Owed</th>{canRemind ? <th className="px-4 py-2"><span className="sr-only">Actions</span></th> : null}</tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {g.invoices.map((i) => {
                      const stage = i.dueAt ? collectionStage(i.dueAt, now, g.client.holdAfterDays) : "due";
                      return (
                        <tr key={i.id}>
                          <td className="px-4 py-2"><Link href={`/admin/finance/invoices/${i.id}`} className="hover:underline">{i.invoiceNumber}</Link></td>
                          <td className="px-4 py-2 whitespace-nowrap">{i.dueAt ? formatDate(i.dueAt) : "—"}</td>
                          <td className="px-4 py-2 tabular-nums">{i.days !== null && i.days > 0 ? i.days : "—"}</td>
                          <td className="px-4 py-2"><Badge variant="outline" className={stage === "hold" || stage === "final" ? "border-destructive/40 text-destructive" : ""}>{STAGE_LABEL[stage]}</Badge></td>
                          <td className="px-4 py-2 whitespace-nowrap">{i.remindersSent} of {REMINDER_DAYS.length}{i.lastReminderAt ? ` · last ${formatDate(i.lastReminderAt)}` : ""}</td>
                          <td className="px-4 py-2 text-right tabular-nums">{formatMoney(i.owed)}</td>
                          {canRemind ? (
                            <td className="px-4 py-2 text-right">
                              {g.client.email && (!i.lastReminderAt || i.lastReminderAt.getTime() < remindAfter)
                                ? <RemindButton invoiceId={i.id} invoiceNumber={i.invoiceNumber} email={g.client.email} />
                                : <span className="text-xs text-muted-foreground">{g.client.email ? "Reminded today" : "No e-mail"}</span>}
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: string; tone?: "bad" }) {
  return (
    <div className="rounded-xl border border-border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={`mt-1 text-lg font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : ""}`}>{value}</dd>
    </div>
  );
}
