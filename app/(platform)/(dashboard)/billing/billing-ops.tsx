"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { formatNaira } from "@/lib/billing/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * CON-004: console billing operations — coupons, invoices (search, detail,
 * void with reason, resend) and the Yusr payments list.
 */

const naira = (k: string | number | null | undefined) => (k === null || k === undefined ? "—" : formatNaira(BigInt(k)));
const toKobo = (nairaText: string) => {
  const n = Number(nairaText.replace(/,/g, ""));
  return Number.isFinite(n) && n > 0 ? String(Math.round(n * 100)) : null;
};
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString() : "—");
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

type Coupon = {
  id: string;
  code: string;
  name: string;
  percentOffBps: number | null;
  amountOffKobo: string | null;
  duration: "ONCE" | "REPEATING" | "FOREVER";
  durationPeriods: number | null;
  maxRedemptions: number | null;
  redeemBy: string | null;
  planCodes: string[];
  status: string;
  redemptions: number;
};

function couponValue(c: Coupon) {
  return c.percentOffBps !== null ? `${c.percentOffBps / 100}% off` : `${naira(c.amountOffKobo)} off`;
}
function couponDuration(c: Coupon) {
  if (c.duration === "FOREVER") return "every period";
  if (c.duration === "ONCE") return "first period";
  return `${c.durationPeriods} periods`;
}

function NewCouponForm({ plans, onDone }: { plans: Array<{ code: string; name: string }>; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<"percent" | "amount">("percent");
  const [value, setValue] = useState("");
  const [duration, setDuration] = useState<Coupon["duration"]>("ONCE");
  const [periods, setPeriods] = useState("3");
  const [max, setMax] = useState("");
  const [redeemBy, setRedeemBy] = useState("");
  const [planCode, setPlanCode] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit() {
    const body: Record<string, unknown> = { code, name, duration };
    if (kind === "percent") {
      const pct = Number(value);
      if (!Number.isFinite(pct) || pct <= 0 || pct > 100) return toast.error("Percentage must be between 0 and 100.");
      body.percentOffBps = Math.round(pct * 100);
    } else {
      const k = toKobo(value);
      if (!k) return toast.error("Enter an amount in naira.");
      body.amountOffKobo = k;
    }
    if (duration === "REPEATING") body.durationPeriods = Number(periods);
    if (max.trim()) body.maxRedemptions = Number(max);
    if (redeemBy) body.redeemBy = new Date(`${redeemBy}T23:59:59`).toISOString();
    if (planCode) body.planCodes = [planCode];
    setBusy(true);
    const r = await apiPost("/api/platform/billing/coupons", body);
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Coupon created.");
    setCode("");
    setName("");
    setValue("");
    onDone();
  }

  return (
    <form
      className="grid gap-3 rounded-md border bg-muted/30 p-3 sm:grid-cols-2 lg:grid-cols-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-1">
        <Label htmlFor="cp-code">Code</Label>
        <Input id="cp-code" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="PILOT50" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cp-name">Name</Label>
        <Input id="cp-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Pilot partners, half price" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cp-value">Discount</Label>
        <div className="flex gap-2">
          <select aria-label="Discount type" className={selectCls} value={kind} onChange={(e) => setKind(e.target.value as "percent" | "amount")}>
            <option value="percent">% off</option>
            <option value="amount">₦ off</option>
          </select>
          <Input id="cp-value" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "percent" ? "50" : "10,000"} />
        </div>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cp-duration">Applies to</Label>
        <div className="flex gap-2">
          <select id="cp-duration" className={selectCls} value={duration} onChange={(e) => setDuration(e.target.value as Coupon["duration"])}>
            <option value="ONCE">First period</option>
            <option value="REPEATING">Several periods</option>
            <option value="FOREVER">Every period</option>
          </select>
          {duration === "REPEATING" && <Input aria-label="Number of periods" className="w-20" inputMode="numeric" value={periods} onChange={(e) => setPeriods(e.target.value)} />}
        </div>
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cp-max">Max workspaces (optional)</Label>
        <Input id="cp-max" inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} placeholder="Unlimited" />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cp-by">Redeem by (optional)</Label>
        <Input id="cp-by" type="date" value={redeemBy} onChange={(e) => setRedeemBy(e.target.value)} />
      </div>
      <div className="grid gap-1">
        <Label htmlFor="cp-plan">Plan (optional)</Label>
        <select id="cp-plan" className={selectCls} value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
          <option value="">Any paid plan</option>
          {plans.map((p) => (
            <option key={p.code} value={p.code}>
              {p.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex items-end">
        <Button type="submit" disabled={busy || !code.trim() || !name.trim() || !value.trim()}>
          Create coupon
        </Button>
      </div>
    </form>
  );
}

export function CouponsCard({ canWrite, plans }: { canWrite: boolean; plans: Array<{ code: string; name: string; status: string }> }) {
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const load = useCallback(async () => {
    const r = await apiGet<{ coupons: Coupon[] }>("/api/platform/billing/coupons");
    if (r.error) return void toast.error(r.error.message);
    setCoupons(r.data?.coupons ?? []);
  }, []);
  useEffect(() => {
    let alive = true;
    apiGet<{ coupons: Coupon[] }>("/api/platform/billing/coupons").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setCoupons(r.data?.coupons ?? []);
    });
    return () => {
      alive = false;
    };
  }, []);
  async function toggle(c: Coupon) {
    const r = await apiPatch(`/api/platform/billing/coupons/${c.id}`, { status: c.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" });
    if (r.error) return toast.error(r.error.message);
    toast.success(c.status === "ACTIVE" ? "Coupon archived. Workspaces that have it keep it." : "Coupon active again.");
    await load();
  }
  const paidPlans = plans.filter((p) => p.code !== "trial" && p.code !== "legacy");
  return (
    <Card>
      <CardHeader>
        <CardTitle>Coupons</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm text-muted-foreground">
          Apply a coupon to a workspace below (Workspace billing). It takes money off its next subscription or renewal invoices, before VAT. Prorated upgrade invoices are not discounted.
        </p>
        {!coupons ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : coupons.length === 0 ? (
          <p className="text-sm text-muted-foreground">No coupons yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Code</th>
                  <th className="py-2 pr-3 font-medium">Discount</th>
                  <th className="py-2 pr-3 font-medium">Applies to</th>
                  <th className="py-2 pr-3 font-medium">Used</th>
                  <th className="py-2 pr-3 font-medium">Redeem by</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {coupons.map((c) => (
                  <tr key={c.id} className="border-t align-top">
                    <td className="py-2 pr-3">
                      <span className="font-mono text-xs">{c.code}</span>
                      <span className="block text-xs text-muted-foreground">{c.name}</span>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{couponValue(c)}</td>
                    <td className="py-2 pr-3">
                      {couponDuration(c)}
                      {c.planCodes.length > 0 && <span className="block text-xs text-muted-foreground">plan: {c.planCodes.join(", ")}</span>}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {c.redemptions}
                      {c.maxRedemptions !== null ? ` / ${c.maxRedemptions}` : ""}
                    </td>
                    <td className="py-2 pr-3">{day(c.redeemBy)}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={c.status === "ACTIVE" ? "secondary" : "outline"}>{c.status.toLowerCase()}</Badge>
                    </td>
                    <td className="py-2 text-right">
                      {canWrite && (
                        <Button size="sm" variant="ghost" onClick={() => toggle(c)}>
                          {c.status === "ACTIVE" ? "Archive" : "Re-activate"}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {canWrite && <NewCouponForm plans={paidPlans} onDone={load} />}
      </CardContent>
    </Card>
  );
}

type InvoiceRow = {
  id: string;
  number: string | null;
  kind: string;
  status: string;
  tenant: { id: string; name: string; slug: string };
  totalKobo: string;
  amountPaidKobo: string;
  dueAt: string | null;
  issuedAt: string | null;
  paidAt: string | null;
  voidReason: string | null;
  discounted: boolean;
  attempts: number;
};
type InvoiceDetail = {
  id: string;
  number: string | null;
  status: string;
  subtotalKobo: string;
  vatKobo: string;
  totalKobo: string;
  amountPaidKobo: string;
  periodStart: string | null;
  periodEnd: string | null;
  voidReason: string | null;
  coupon: string | null;
  lines: Array<{ kind: string; description: string; quantity: number; amountKobo: string }>;
  attempts: Array<{ id: string; attempt: number; reference: string; status: string; mode: string; amountKobo: string; amountReceivedKobo: string; createdAt: string }>;
};

const STATUS_VARIANT: Record<string, "secondary" | "outline" | "destructive"> = { PAID: "secondary", OPEN: "outline", PARTIALLY_PAID: "outline", VOID: "outline", UNCOLLECTIBLE: "destructive" };

function InvoiceDetailPanel({ id, canWrite, onChanged }: { id: string; canWrite: boolean; onChanged: () => void }) {
  const [d, setD] = useState<InvoiceDetail | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const r = await apiGet<InvoiceDetail>(`/api/platform/billing/invoices/${id}`);
    if (r.error) return void toast.error(r.error.message);
    setD(r.data);
  }, [id]);
  useEffect(() => {
    let alive = true;
    apiGet<InvoiceDetail>(`/api/platform/billing/invoices/${id}`).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setD(r.data);
    });
    return () => {
      alive = false;
    };
  }, [id]);
  if (!d) return <p className="p-3 text-sm text-muted-foreground">Loading…</p>;
  const unpaid = (d.status === "OPEN" || d.status === "DRAFT") && d.amountPaidKobo === "0";
  const resendable = d.status === "OPEN" || d.status === "PARTIALLY_PAID";

  async function doVoid() {
    if (reason.trim().length < 5) return toast.error("Give a reason (5+ characters); it is kept in the audit log.");
    setBusy(true);
    const r = await apiPost<{ outcome: "done" | "approval_requested" }>(`/api/platform/billing/invoices/${id}/void`, { reason });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    // CON-004: invoices of ₦100,000 or more need a second staff member.
    if (r.data?.outcome === "approval_requested") toast.success("Sent for approval. A different staff member has to approve the void on the Approvals page.");
    else toast.success("Invoice voided.");
    setReason("");
    await load();
    onChanged();
  }
  async function resend() {
    setBusy(true);
    const r = await apiPost(`/api/platform/billing/invoices/${id}/resend`, {});
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Invoice e-mail queued to the owners.");
  }

  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3 text-sm">
      <div className="grid gap-1 sm:grid-cols-2">
        <p>
          Period: {day(d.periodStart)} – {day(d.periodEnd)}
        </p>
        {d.coupon && <p>Coupon: <span className="font-mono text-xs">{d.coupon}</span></p>}
        {d.voidReason && <p className="sm:col-span-2">Voided: {d.voidReason}</p>}
      </div>
      <table className="w-full">
        <tbody>
          {d.lines.map((l, i) => (
            <tr key={i} className="border-t first:border-0">
              <td className="py-1 pr-3">
                {l.description}
                {l.quantity > 1 ? ` ×${l.quantity}` : ""}
              </td>
              <td className="py-1 text-right tabular-nums">{naira(l.amountKobo)}</td>
            </tr>
          ))}
          <tr className="border-t text-muted-foreground">
            <td className="py-1 pr-3">VAT</td>
            <td className="py-1 text-right tabular-nums">{naira(d.vatKobo)}</td>
          </tr>
          <tr className="border-t font-medium">
            <td className="py-1 pr-3">Total (paid {naira(d.amountPaidKobo)})</td>
            <td className="py-1 text-right tabular-nums">{naira(d.totalKobo)}</td>
          </tr>
        </tbody>
      </table>
      {d.number && d.status !== "DRAFT" && (
        <a className="inline-block text-sm font-medium text-primary underline-offset-4 hover:underline" href={`/api/platform/billing/invoices/${id}/pdf`} download>
          Download PDF
        </a>
      )}
      <div>
        <p className="mb-1 font-medium">Yusr payments</p>
        {d.attempts.length === 0 ? (
          <p className="text-muted-foreground">No payment started.</p>
        ) : (
          <ul className="space-y-1">
            {d.attempts.map((a) => (
              <li key={a.id} className="flex flex-wrap gap-2">
                <span className="font-mono text-xs">{a.reference}</span>
                <Badge variant="outline">{a.status.toLowerCase().replace("_", " ")}</Badge>
                <span className="tabular-nums">
                  {naira(a.amountReceivedKobo)} of {naira(a.amountKobo)}
                </span>
                <span className="text-muted-foreground">
                  {a.mode} · {new Date(a.createdAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {canWrite && (unpaid || resendable) && (
        <div className="flex flex-wrap items-end gap-2 border-t pt-3">
          {resendable && (
            <Button size="sm" variant="outline" disabled={busy} onClick={resend}>
              Send again
            </Button>
          )}
          {unpaid && (
            <>
              <div className="grid min-w-64 flex-1 gap-1">
                <Label htmlFor={`void-${id}`}>Reason to void (audited)</Label>
                <Input id={`void-${id}`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Issued on the wrong plan" />
              </div>
              <Button size="sm" variant="destructive" disabled={busy} onClick={doVoid}>
                Void invoice
              </Button>
              <p className="w-full text-xs text-muted-foreground">A voided renewal is issued again by the next billing run. To waive a period, use Extend or Gift instead.</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function InvoicesCard({ canWrite }: { canWrite: boolean }) {
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<InvoiceRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const fetchPage = useCallback(async (cursor?: string) => {
    const p = new URLSearchParams();
    if (q.trim()) p.set("q", q.trim());
    if (status) p.set("status", status);
    if (cursor) p.set("cursor", cursor);
    const r = await apiGet<{ invoices: InvoiceRow[]; nextCursor: string | null }>(`/api/platform/billing/invoices?${p}`);
    if (r.error) return void toast.error(r.error.message);
    setRows((prev) => (cursor ? [...(prev ?? []), ...(r.data?.invoices ?? [])] : (r.data?.invoices ?? [])));
    setNext(r.data?.nextCursor ?? null);
  }, [q, status]);

  useEffect(() => {
    let alive = true;
    apiGet<{ invoices: InvoiceRow[]; nextCursor: string | null }>("/api/platform/billing/invoices").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setRows(r.data?.invoices ?? []);
      setNext(r.data?.nextCursor ?? null);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Invoices</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void fetchPage();
          }}
        >
          <Input aria-label="Search invoices" className="max-w-xs" placeholder="Invoice number or workspace" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Invoice status" className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            {["OPEN", "PARTIALLY_PAID", "PAID", "VOID", "UNCOLLECTIBLE", "DRAFT"].map((s) => (
              <option key={s} value={s}>
                {s.toLowerCase().replace("_", " ")}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        {!rows ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No invoices match.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Number</th>
                  <th className="py-2 pr-3 font-medium">Workspace</th>
                  <th className="py-2 pr-3 font-medium">Kind</th>
                  <th className="py-2 pr-3 font-medium">Issued</th>
                  <th className="py-2 pr-3 font-medium">Due</th>
                  <th className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((i) => (
                  <InvoiceRowView key={i.id} i={i} open={open === i.id} onToggle={() => setOpen(open === i.id ? null : i.id)} canWrite={canWrite} onChanged={() => fetchPage()} />
                ))}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <Button variant="ghost" size="sm" onClick={() => fetchPage(next)}>
            Load more
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function InvoiceRowView({ i, open, onToggle, canWrite, onChanged }: { i: InvoiceRow; open: boolean; onToggle: () => void; canWrite: boolean; onChanged: () => void }) {
  return (
    <>
      <tr className="border-t align-top">
        <td className="py-2 pr-3 font-mono text-xs">{i.number ?? "draft"}</td>
        <td className="py-2 pr-3">
          {i.tenant.name}
          <span className="block font-mono text-xs text-muted-foreground">{i.tenant.slug}</span>
        </td>
        <td className="py-2 pr-3">
          {i.kind.toLowerCase()}
          {i.discounted && <span className="block text-xs text-muted-foreground">coupon</span>}
        </td>
        <td className="py-2 pr-3">{day(i.issuedAt)}</td>
        <td className="py-2 pr-3">{day(i.dueAt)}</td>
        <td className="py-2 pr-3 text-right tabular-nums">{naira(i.totalKobo)}</td>
        <td className="py-2 pr-3">
          <Badge variant={STATUS_VARIANT[i.status] ?? "outline"}>{i.status.toLowerCase().replace("_", " ")}</Badge>
        </td>
        <td className="py-2 text-right">
          <Button size="sm" variant="ghost" aria-expanded={open} onClick={onToggle}>
            {open ? "Hide" : "Details"}
          </Button>
        </td>
      </tr>
      {open && (
        <tr>
          <td colSpan={8} className="pb-3">
            <InvoiceDetailPanel id={i.id} canWrite={canWrite} onChanged={onChanged} />
          </td>
        </tr>
      )}
    </>
  );
}

type PaymentRow = {
  id: string;
  reference: string;
  providerTxnId: string | null;
  status: string;
  mode: string;
  purpose: "invoice" | "credit_topup";
  tenant: { id: string; name: string; slug: string };
  invoice: { id: string; number: string | null; status: string } | null;
  amountKobo: string;
  amountReceivedKobo: string;
  createdAt: string;
};

const PAYMENT_FILTERS = ["PENDING", "PAID", "UNDERPAID", "OVERPAID", "LATE_PAYMENT", "EXPIRED", "CANCELLED", "FAILED", "REVERSED"];

export function PaymentsCard() {
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
  const [next, setNext] = useState<string | null>(null);

  const fetchPage = useCallback(async (cursor?: string) => {
    const p = new URLSearchParams();
    if (status) p.set("status", status);
    if (q.trim()) p.set("q", q.trim());
    if (cursor) p.set("cursor", cursor);
    const r = await apiGet<{ payments: PaymentRow[]; nextCursor: string | null }>(`/api/platform/billing/payments?${p}`);
    if (r.error) return void toast.error(r.error.message);
    setRows((prev) => (cursor ? [...(prev ?? []), ...(r.data?.payments ?? [])] : (r.data?.payments ?? [])));
    setNext(r.data?.nextCursor ?? null);
  }, [status, q]);

  useEffect(() => {
    let alive = true;
    apiGet<{ payments: PaymentRow[]; nextCursor: string | null }>("/api/platform/billing/payments").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setRows(r.data?.payments ?? []);
      setNext(r.data?.nextCursor ?? null);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Payments (Yusr)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">Every transfer or card payment started for a subscription invoice or a credit top-up. Problems that need a person are in Payment exceptions above.</p>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void fetchPage();
          }}
        >
          <Input aria-label="Search payments" className="max-w-xs" placeholder="Reference, invoice or workspace" value={q} onChange={(e) => setQ(e.target.value)} />
          <select aria-label="Payment status" className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            {PAYMENT_FILTERS.map((s) => (
              <option key={s} value={s}>
                {s.toLowerCase().replace("_", " ")}
              </option>
            ))}
          </select>
          <Button type="submit" variant="outline">
            Search
          </Button>
        </form>
        {!rows ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No payments match.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Started</th>
                  <th className="py-2 pr-3 font-medium">Workspace</th>
                  <th className="py-2 pr-3 font-medium">For</th>
                  <th className="py-2 pr-3 font-medium">Reference</th>
                  <th className="py-2 pr-3 text-right font-medium">Received / due</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.id} className="border-t align-top">
                    <td className="py-2 pr-3 whitespace-nowrap">{new Date(a.createdAt).toLocaleString()}</td>
                    <td className="py-2 pr-3">{a.tenant.name}</td>
                    <td className="py-2 pr-3">{a.purpose === "invoice" ? <span className="font-mono text-xs">{a.invoice?.number ?? "invoice"}</span> : "Credit top-up"}</td>
                    <td className="py-2 pr-3 font-mono text-xs">
                      {a.reference}
                      {a.mode !== "live" && <span className="ml-1 text-muted-foreground">({a.mode})</span>}
                    </td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {naira(a.amountReceivedKobo)} / {naira(a.amountKobo)}
                    </td>
                    <td className="py-2">
                      <Badge variant={a.status === "PAID" ? "secondary" : a.status === "REVERSED" || a.status === "FAILED" ? "destructive" : "outline"}>{a.status.toLowerCase().replace("_", " ")}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <Button variant="ghost" size="sm" onClick={() => fetchPage(next)}>
            Load more
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
