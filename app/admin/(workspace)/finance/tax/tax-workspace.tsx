"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch, apiPost } from "@/lib/client/api";
import { formatMoney } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { RemittancesSection, type Remittance } from "./remittances";

type Rule = { id: string; kind: "VAT" | "WHT"; appliesTo: "SALES" | "PURCHASES"; itemCode: string | null; name: string; ratePercent: string; effectiveFrom: string; effectiveTo: string | null; active: boolean; inForce: boolean };
type Entry = { id: string; date: string; kind: string; direction: "OUTPUT" | "WHT_CREDIT" | "WHT_PAYABLE"; sourceType: string; sourceId: string; sourceLabel: string | null; partyName: string | null; itemCode: string | null; baseAmount: string; ratePercent: string | null; taxAmount: string; posted: boolean };
type Report = { period: string; totals: { vatOutput: string; vatTaxable: string; whtCredit: string; whtCreditBase: string; whtPayable: string; whtPayableBase: string; vatDue: string; vatRemitted: string; vatOutstanding: string; whtRemitted: string; whtOutstanding: string }; unposted: number; entries: Entry[]; remittances: Remittance[] };
type Profile = { tin: string | null; vatNumber: string | null; eInvoiceEnabled: boolean; eInvoiceProvider: string; nrsBusinessId: string | null; nrsServiceId: string | null };
type TransportStatus = { allowed: boolean; reason: string | null };
type Availability = { stub: TransportStatus; nrs: TransportStatus };
type QueueItem = { id: string; kind: "invoice" | "credit_note"; invoiceId: string; number: string; status: string; attempts: number; lastError: string | null; nextAttemptAt: string | null };

const ITEMS: { value: string; label: string }[] = [
  { value: "", label: "Everything (default rate)" },
  { value: "PMS", label: "PMS (petrol)" },
  { value: "AGO", label: "AGO (diesel)" },
  { value: "DPK", label: "DPK (kerosene)" },
  { value: "LPG", label: "LPG (gas)" },
  { value: "HAULAGE", label: "Haulage and transport" },
  { value: "LUBRICANTS", label: "Lubricants" },
  { value: "SERVICES", label: "Other services" },
];
const itemLabel = (code: string | null) => ITEMS.find((i) => i.value === (code ?? ""))?.label ?? code ?? "Everything";

const RULE_TYPES = [
  { value: "VAT:SALES", label: "VAT on sales (client invoices)" },
  { value: "WHT:SALES", label: "WHT clients withhold from our invoices" },
  { value: "WHT:PURCHASES", label: "WHT we withhold from supplier payments" },
] as const;
const ruleTypeLabel = (r: Pick<Rule, "kind" | "appliesTo">) => RULE_TYPES.find((t) => t.value === `${r.kind}:${r.appliesTo}`)?.label ?? `${r.kind} · ${r.appliesTo}`;

const DIRECTION: Record<Entry["direction"], string> = { OUTPUT: "VAT charged", WHT_CREDIT: "WHT withheld by client", WHT_PAYABLE: "WHT withheld from supplier" };

function sourceHref(e: Entry) {
  if (e.sourceType === "ClientInvoice") return `/admin/station/clients/invoices/${e.sourceId}`;
  if (e.sourceType === "ClientPayment") return `/admin/station/clients/invoices/receipts/${encodeURIComponent(e.sourceId)}`;
  return null;
}

export function TaxWorkspace({ period, maxPeriod, report, rules, profile, availability, queue, today, isOwner, canRetry }: {
  period: string; maxPeriod: string; report: Report; rules: Rule[]; profile: Profile; availability: Availability; queue: QueueItem[]; today: string; isOwner: boolean; canRetry: boolean;
}) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const href = (format: "csv" | "xlsx") => `/api/tenant/finance/tax/report?period=${encodeURIComponent(period)}&format=${format}`;

  return (
    <div className="flex flex-col gap-8">
      {confirmDialog}
      <ReportSection period={period} maxPeriod={maxPeriod} report={report} href={href} onPeriod={(p) => router.push(`/admin/finance/tax?period=${encodeURIComponent(p)}`)} />
      <RemittancesSection
        period={period}
        today={today}
        remittances={report.remittances}
        owed={{ vat: report.totals.vatOutstanding, wht: report.totals.whtOutstanding, vatRemitted: report.totals.vatRemitted, whtRemitted: report.totals.whtRemitted }}
        isOwner={isOwner}
        onChanged={() => router.refresh()}
      />
      <RulesSection rules={rules} today={today} isOwner={isOwner} confirm={confirm} onChanged={() => router.refresh()} />
      <SettingsSection profile={profile} availability={availability} isOwner={isOwner} confirm={confirm} onChanged={() => router.refresh()} />
      {profile.eInvoiceEnabled || queue.length ? <QueueSection queue={queue} canRetry={canRetry} onChanged={() => router.refresh()} /> : null}
    </div>
  );
}

function Total({ label, value, help }: { label: string; value: string; help: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card p-4">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xl font-semibold tabular-nums">{formatMoney(value)}</span>
      <span className="text-xs text-muted-foreground">{help}</span>
    </div>
  );
}

function ReportSection({ period, maxPeriod, report, href, onPeriod }: { period: string; maxPeriod: string; report: Report; href: (f: "csv" | "xlsx") => string; onPeriod: (p: string) => void }) {
  const t = report.totals;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h2 className="text-lg font-semibold">Tax report</h2>
          <label className="flex w-fit flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Month</span>
            <Input type="month" value={period} max={maxPeriod} onChange={(e) => e.target.value && onPeriod(e.target.value)} className="w-44" />
          </label>
        </div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant="outline"><a href={href("csv")} download>CSV</a></Button>
          <Button asChild size="sm" variant="outline"><a href={href("xlsx")} download>Excel</a></Button>
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <Total label="VAT charged (owed to NRS)" value={t.vatOutput} help={`On ${formatMoney(t.vatTaxable)} of taxable sales. No input VAT is deducted yet.`} />
        <Total label="WHT withheld by clients" value={t.whtCredit} help={`On ${formatMoney(t.whtCreditBase)} paid. Collect each client's credit note to claim it.`} />
        <Total label="WHT withheld from suppliers" value={t.whtPayable} help={`On ${formatMoney(t.whtPayableBase)} paid. Remit to NRS by the deadline.`} />
      </div>
      {report.unposted > 0 ? (
        <p className="text-sm text-amber-700 dark:text-amber-400">{report.unposted} tax {report.unposted === 1 ? "entry is" : "entries are"} not in the books yet (the month may be closed, or posting failed). They post when the ledger catches up.</p>
      ) : null}
      {report.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No tax recorded in this month.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Date</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Reference</th><th className="px-3 py-2">Party</th><th className="px-3 py-2">Item</th>
                <th className="px-3 py-2 text-right">Base</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">Tax</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {report.entries.map((e) => {
                const link = sourceHref(e);
                return (
                  <tr key={e.id}>
                    <td className="whitespace-nowrap px-3 py-2">{e.date}</td>
                    <td className="px-3 py-2">{DIRECTION[e.direction]}</td>
                    <td className="px-3 py-2">{link ? <Link href={link} className="hover:underline">{e.sourceLabel ?? e.sourceId}</Link> : e.sourceLabel ?? e.sourceId}</td>
                    <td className="px-3 py-2">{e.partyName ?? "—"}</td>
                    <td className="px-3 py-2">{e.itemCode ? itemLabel(e.itemCode) : "—"}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatMoney(e.baseAmount)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{e.ratePercent === null ? "mixed" : `${Number(e.ratePercent)}%`}</td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">{formatMoney(e.taxAmount)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

type Confirm = ReturnType<typeof useConfirm>[0];

function RulesSection({ rules, today, isOwner, confirm, onChanged }: { rules: Rule[]; today: string; isOwner: boolean; confirm: Confirm; onChanged: () => void }) {
  const [type, setType] = useState<(typeof RULE_TYPES)[number]["value"]>("WHT:PURCHASES");
  const [item, setItem] = useState("");
  const [name, setName] = useState("");
  const [rate, setRate] = useState("");
  const [from, setFrom] = useState(today);
  const [busy, setBusy] = useState(false);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const ratePercent = Number(rate);
    if (!Number.isFinite(ratePercent) || ratePercent < 0 || ratePercent > 100) return toast.error("Enter a rate between 0 and 100.");
    const [kind, appliesTo] = type.split(":") as ["VAT" | "WHT", "SALES" | "PURCHASES"];
    setBusy(true);
    const res = await apiPost("/api/tenant/finance/tax/rules", { kind, appliesTo, itemCode: item || null, name: name.trim() || `${kind} ${itemLabel(item || null)}`, ratePercent, effectiveFrom: from });
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success("Tax rate saved.");
    setName(""); setRate("");
    onChanged();
  }

  async function toggle(r: Rule) {
    if (r.active) {
      const ok = await confirm({
        title: `Switch off ${r.name}?`,
        description: "New invoices and payments stop using this rate. Tax already recorded keeps it.",
        confirmLabel: "Switch off",
        destructive: true,
      });
      if (!ok) return;
    }
    const res = await apiPatch(`/api/tenant/finance/tax/rules/${r.id}`, { active: !r.active });
    if (res.error) return toast.error(res.error.message);
    toast.success(r.active ? "Rate switched off." : "Rate switched on.");
    onChanged();
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Rates</h2>
      <p className="max-w-3xl text-sm text-muted-foreground">
        A rate for one product or service wins over the default rate. Fuel is VAT-exempt today, so leave VAT off fuel unless the law changes. A new rate for the same item ends the current one the day before it starts.
      </p>
      {rules.length === 0 ? (
        <p className="text-sm text-muted-foreground">No rates yet: invoices carry no VAT and no WHT is withheld.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">Name</th><th className="px-3 py-2">Applies to</th><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2">From</th><th className="px-3 py-2">Until</th><th className="px-3 py-2">Status</th>{isOwner ? <th className="px-3 py-2" /> : null}</tr>
            </thead>
            <tbody className="divide-y">
              {rules.map((r) => (
                <tr key={r.id} className={r.inForce ? "" : "text-muted-foreground"}>
                  <td className="px-3 py-2 font-medium">{r.name}</td>
                  <td className="px-3 py-2">{ruleTypeLabel(r)}</td>
                  <td className="px-3 py-2">{itemLabel(r.itemCode)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{Number(r.ratePercent)}%</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.effectiveFrom}</td>
                  <td className="whitespace-nowrap px-3 py-2">{r.effectiveTo ?? "—"}</td>
                  <td className="px-3 py-2">{!r.active ? "Off" : r.inForce ? "In force" : r.effectiveFrom > today ? "Starts later" : "Ended"}</td>
                  {isOwner ? <td className="px-3 py-2 text-right"><Button size="sm" variant="ghost" onClick={() => void toggle(r)}>{r.active ? "Switch off" : "Switch on"}</Button></td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isOwner ? (
        <form onSubmit={add} className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="space-y-1.5 lg:col-span-2">
            <Label htmlFor="tax-type">Tax</Label>
            <select id="tax-type" value={type} onChange={(e) => setType(e.target.value as typeof type)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {RULE_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tax-item">Product or service</Label>
            <select id="tax-item" value={item} onChange={(e) => setItem(e.target.value)} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
              {ITEMS.map((i) => <option key={i.value} value={i.value}>{i.label}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tax-name">Name</Label>
            <Input id="tax-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="WHT on supplies" maxLength={80} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tax-rate">Rate (%)</Label>
            <Input id="tax-rate" inputMode="decimal" required value={rate} onChange={(e) => setRate(e.target.value)} placeholder="5" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="tax-from">From</Label>
            <Input id="tax-from" type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div className="flex justify-end sm:col-span-2 lg:col-span-6">
            <Button type="submit" size="sm" disabled={busy}>{busy ? "Saving…" : "Add rate"}</Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}

const TRANSPORT_LABEL: Record<string, string> = {
  stub: "Test transport (STUB- IRNs, nothing reaches NRS)",
  nrs: "Live NRS e-invoicing (real IRNs)",
};

function SettingsSection({ profile, availability, isOwner, confirm, onChanged }: { profile: Profile; availability: Availability; isOwner: boolean; confirm: Confirm; onChanged: () => void }) {
  const [tin, setTin] = useState(profile.tin ?? "");
  const [vatNumber, setVatNumber] = useState(profile.vatNumber ?? "");
  const [businessId, setBusinessId] = useState(profile.nrsBusinessId ?? "");
  const [serviceId, setServiceId] = useState(profile.nrsServiceId ?? "");
  const [busy, setBusy] = useState(false);
  const current = profile.eInvoiceProvider === "nrs" ? availability.nrs : availability.stub;

  async function save(patch: Record<string, unknown>, done: string) {
    setBusy(true);
    const res = await apiPatch("/api/tenant/finance/tax/settings", patch);
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(done);
    onChanged();
  }

  async function toggleEInvoice(on: boolean) {
    const live = profile.eInvoiceProvider === "nrs";
    const ok = await confirm(on
      ? {
          title: "Turn NRS e-invoicing on?",
          description: live
            ? "Every invoice you issue from now on is validated and signed by NRS, and gets a real IRN and QR code. Payments and credit notes are reported to NRS too."
            : "Every invoice you issue from now on gets a test IRN and QR code from the test transport. Nothing is sent to NRS.",
          confirmLabel: "Turn on",
        }
      : { title: "Turn NRS e-invoicing off?", description: "New invoices won't be sent. IRNs already received stay on their invoices, and credit notes on them still go to NRS.", confirmLabel: "Turn off", destructive: true });
    if (ok) await save({ eInvoiceEnabled: on }, on ? "E-invoicing is on." : "E-invoicing is off.");
  }

  async function chooseTransport(next: string) {
    if (next === profile.eInvoiceProvider) return;
    const ok = await confirm({
      title: next === "nrs" ? "Use live NRS e-invoicing?" : "Use the test transport?",
      description: next === "nrs"
        ? "Invoices issued from now on are sent to the real NRS API and get legal IRNs. Invoices that already have a test IRN keep it."
        : "Invoices issued from now on get test IRNs only. Nothing is sent to NRS.",
      confirmLabel: "Switch",
    });
    if (ok) await save({ eInvoiceProvider: next }, "Transport changed.");
  }

  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">Tax details and e-invoicing</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save({ tin: tin.trim() || null, vatNumber: vatNumber.trim() || null, nrsBusinessId: businessId.trim() || null, nrsServiceId: serviceId.trim() || null }, "Tax details saved.");
        }}
        className="grid max-w-2xl gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2"
      >
        <div className="space-y-1.5">
          <Label htmlFor="tax-tin">Business TIN</Label>
          <Input id="tax-tin" value={tin} disabled={!isOwner} onChange={(e) => setTin(e.target.value)} placeholder="12345678-0001" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tax-vat">VAT registration number (optional)</Label>
          <Input id="tax-vat" value={vatNumber} disabled={!isOwner} onChange={(e) => setVatNumber(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tax-nrs-business">NRS business ID</Label>
          <Input id="tax-nrs-business" value={businessId} disabled={!isOwner} onChange={(e) => setBusinessId(e.target.value)} placeholder="From the NRS dashboard" className="font-mono text-xs" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="tax-nrs-service">NRS service ID</Label>
          <Input id="tax-nrs-service" value={serviceId} disabled={!isOwner} maxLength={8} onChange={(e) => setServiceId(e.target.value.toUpperCase())} placeholder="8 letters and digits" className="font-mono" />
        </div>
        <div className="space-y-1.5 sm:col-span-2">
          <Label htmlFor="tax-transport">Transport</Label>
          <select
            id="tax-transport"
            value={profile.eInvoiceProvider}
            disabled={!isOwner || busy}
            onChange={(e) => void chooseTransport(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {(["stub", "nrs"] as const).map((p) => (
              <option key={p} value={p} disabled={!availability[p].allowed && p !== profile.eInvoiceProvider}>
                {TRANSPORT_LABEL[p]}{availability[p].allowed ? "" : " (not available)"}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-center justify-between gap-3 sm:col-span-2">
          <div className="flex items-center gap-2">
            <Switch id="tax-einvoice" checked={profile.eInvoiceEnabled} disabled={!isOwner || busy || (!profile.eInvoiceEnabled && !current.allowed)} onCheckedChange={(v) => void toggleEInvoice(v)} />
            <Label htmlFor="tax-einvoice">NRS e-invoicing (IRN and QR on issued invoices)</Label>
          </div>
          {isOwner ? <Button type="submit" size="sm" disabled={busy}>Save details</Button> : null}
        </div>
        <div className="flex flex-col gap-1 text-xs text-muted-foreground sm:col-span-2">
          <p>The NRS business ID and service ID come from your NRS e-invoicing account. The service ID is the middle part of every IRN (for example INV000123-94ND90NR-20270102).</p>
          {current.reason ? <p className="text-amber-700 dark:text-amber-400">{current.reason}</p> : null}
          {profile.eInvoiceProvider === "stub" && !availability.nrs.allowed && availability.nrs.reason ? <p>Live NRS: {availability.nrs.reason}</p> : null}
          {!isOwner ? <p>Only the business owner can change these.</p> : null}
        </div>
      </form>
    </section>
  );
}

function QueueSection({ queue, canRetry, onChanged }: { queue: QueueItem[]; canRetry: boolean; onChanged: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function retry(q: QueueItem) {
    setBusy(q.id);
    const body = q.kind === "credit_note" ? { action: "submit_note", noteId: q.id } : {};
    const res = await apiPost<{ outcome: { status: string; error?: string | null } }>(`/api/tenant/clients/invoices/${q.invoiceId}/e-invoice`, body);
    setBusy(null);
    if (res.error) return toast.error(res.error.message);
    if (res.data?.outcome.status === "SUBMITTED") toast.success(q.kind === "credit_note" ? "Sent: the credit note has its IRN." : "Sent: the invoice has its IRN.");
    else toast.error(res.data?.outcome.error ?? "It failed again.");
    onChanged();
  }
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-lg font-semibold">E-invoices waiting</h2>
      {queue.length === 0 ? (
        <p className="text-sm text-muted-foreground">Every issued invoice and credit note has its IRN.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border">
          {queue.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
              <div className="flex flex-col">
                <Link href={`/admin/station/clients/invoices/${q.invoiceId}`} className="font-medium hover:underline">
                  {q.kind === "credit_note" ? `Credit note ${q.number}` : q.number}
                </Link>
                <span className="text-muted-foreground">
                  {q.status === "FAILED" ? "Failed" : "Waiting"} after {q.attempts} {q.attempts === 1 ? "try" : "tries"}{q.lastError ? `: ${q.lastError}` : ""}
                  {q.nextAttemptAt ? ` · next try ${new Date(q.nextAttemptAt).toLocaleString("en-NG")}` : q.status === "FAILED" ? " · no automatic retry" : ""}
                </span>
              </div>
              {canRetry ? <Button size="sm" variant="outline" disabled={busy === q.id} onClick={() => void retry(q)}>{busy === q.id ? "Sending…" : "Retry now"}</Button> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
