"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { formatNaira } from "@/lib/billing/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { CancelSubscriptionDialog } from "./workspace-exit";

type Invoice = {
  id: string;
  number: string | null;
  kind: string;
  status: string;
  totalKobo: string;
  amountDueKobo: string;
  periodStart: string | null;
  periodEnd: string | null;
  dueAt: string | null;
  paidAt: string | null;
};
type Plan = { code: string; name: string; description: string | null; interval: "MONTH" | "YEAR"; priceKobo: string; entitlements: Record<string, unknown> };
type Overview = {
  subscription: {
    status: string;
    plan: { code: string; name: string; interval: string; priceKobo: string };
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    graceEndsAt: string | null;
    cancelAtPeriodEnd: boolean;
    scheduledChange: unknown;
  } | null;
  access: { access: string; banner: { tone: string; title: string; body: string } | null } | null;
  creditKobo: string;
  coupon: { code: string; name: string; description: string; periods: number | null; used: number; planCodes: string[] } | null;
  /** Q6: add-on price rises announced to this workspace, before they apply. */
  addonPriceRises?: Array<{ addonCode: string; addonName: string; currentPriceKobo: string; newPriceKobo: string; effectiveAt: string }>;
  entitlements: Record<string, number | null | string[] | Record<string, boolean>> | null;
  usage: Record<string, number> | null;
  invoices: Invoice[];
  catalogue: { plans: Plan[] };
};
type Instructions = {
  reference: string;
  status: string;
  amountKobo: string;
  checkoutUrl: string | null;
  transfer: { accountNumber: string; bankName: string; accountName: string; amountKobo: string; expiresAt: string } | null;
  expiresAt: string | null;
};

const STATUS_LABEL: Record<string, string> = {
  TRIALING: "Free trial",
  TRIAL_EXPIRED: "Trial ended",
  ACTIVE: "Active",
  PAST_DUE: "Payment overdue",
  SUSPENDED: "Read-only",
  CANCELLED: "Cancelled",
};
const naira = (k: string | null | undefined) => (k ? formatNaira(BigInt(k)) : "—");
const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");

function useCountdown(iso: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [iso]);
  if (!iso) return null;
  const ms = Math.max(0, new Date(iso).getTime() - now);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

/** CON-004 (follow-up): the coupon running on the workspace, or a box to enter a code. */
function CouponCard({ coupon, onDone }: { coupon: Overview["coupon"]; onDone: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  async function redeem() {
    if (code.trim().length < 3) return void toast.error("Enter the code you were given.");
    setBusy(true);
    const r = await apiPost<{ coupon: NonNullable<Overview["coupon"]> }>("/api/tenant/billing/coupon", { code: code.trim() });
    setBusy(false);
    if (r.error) return void toast.error(r.error.message);
    toast.success(`Coupon ${r.data?.coupon.code ?? ""} applied. It discounts your next plan invoice.`);
    setCode("");
    onDone();
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Coupon</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {coupon ? (
          <>
            <p className="font-medium">
              {coupon.code} · {coupon.name}
            </p>
            <p className="text-muted-foreground">
              {coupon.description}.{" "}
              {coupon.periods === null ? "Applies to every plan invoice." : `Used on ${coupon.used} of ${coupon.periods} plan invoice${coupon.periods === 1 ? "" : "s"}.`}
              {coupon.planCodes.length ? ` Only for these plans: ${coupon.planCodes.join(", ")}.` : ""}
            </p>
          </>
        ) : (
          <div className="space-y-2">
            <Label htmlFor="coupon-code">Have a coupon code?</Label>
            <div className="flex gap-2">
              <Input id="coupon-code" autoComplete="off" maxLength={32} placeholder="CODE" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
              <Button variant="outline" onClick={redeem} disabled={busy}>
                {busy ? "Checking…" : "Apply"}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">Apply it before choosing a plan. The discount shows on your next plan invoice.</p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function PaymentPanel({ invoice, creditKobo, onDone }: { invoice: Invoice; creditKobo: string; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [ins, setIns] = useState<Instructions | null>(null);
  const [paid, setPaid] = useState(false);
  const left = useCountdown(ins?.transfer?.expiresAt);
  const canUseCredit = BigInt(creditKobo || "0") >= BigInt(invoice.amountDueKobo || "0");
  const poll = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!ins || paid) return;
    poll.current = setInterval(async () => {
      const r = await apiGet<{ status: string }>(`/api/tenant/billing/invoices/${invoice.id}`);
      if (r.data?.status === "PAID") {
        setPaid(true);
        toast.success("Payment received. Thank you!");
        onDone();
      }
    }, 5000);
    return () => {
      if (poll.current) clearInterval(poll.current);
    };
  }, [ins, paid, invoice.id, onDone]);

  async function start() {
    setBusy(true);
    const r = await apiPost<Instructions>(`/api/tenant/billing/invoices/${invoice.id}/pay`, { method: "transfer" });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    setIns(r.data);
  }
  async function payFromCredit() {
    setBusy(true);
    const r = await apiPost<{ settled: boolean }>(`/api/tenant/billing/invoices/${invoice.id}/pay`, { method: "credit" });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    setPaid(true);
    toast.success("Paid from your credit.");
    onDone();
  }

  if (paid) return <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">Paid. Your workspace is up to date.</p>;

  return (
    <div className="space-y-4">
      {!ins ? (
        <div className="flex flex-wrap gap-2">
          <Button onClick={start} disabled={busy}>
            {busy ? "Preparing…" : `Pay ${naira(invoice.amountDueKobo)}`}
          </Button>
          {canUseCredit && (
            <Button variant="outline" onClick={payFromCredit} disabled={busy}>
              Pay from credit ({naira(creditKobo)})
            </Button>
          )}
        </div>
      ) : (
        <div className="space-y-3" aria-live="polite">
          {ins.transfer && (
            <div className="rounded-lg border bg-muted/40 p-4">
              <p className="mb-3 text-sm text-muted-foreground">
                Transfer exactly <strong className="text-foreground">{naira(ins.transfer.amountKobo)}</strong> to this account. It is only for this invoice.
              </p>
              <dl className="grid gap-2 text-sm sm:grid-cols-3">
                <div>
                  <dt className="text-muted-foreground">Account number</dt>
                  <dd className="flex items-center gap-2 font-mono text-lg font-semibold">
                    {ins.transfer.accountNumber}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => navigator.clipboard?.writeText(ins.transfer!.accountNumber).then(() => toast.success("Copied"))}
                    >
                      Copy
                    </Button>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Bank</dt>
                  <dd className="font-medium">{ins.transfer.bankName}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Account name</dt>
                  <dd className="font-medium">{ins.transfer.accountName}</dd>
                </div>
              </dl>
              {left && <p className="mt-3 text-xs text-muted-foreground">Expires in {left}. We confirm automatically once the money arrives.</p>}
            </div>
          )}
          {ins.checkoutUrl && (
            <a className="text-sm font-medium text-primary underline-offset-4 hover:underline" href={ins.checkoutUrl} target="_blank" rel="noreferrer">
              Prefer card? Open the secure checkout
            </a>
          )}
          <p className="text-xs text-muted-foreground">Waiting for payment… this page updates by itself.</p>
        </div>
      )}
    </div>
  );
}

export function BillingView({ signupPlan = null }: { signupPlan?: string | null } = {}) {
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [payInvoiceId, setPayInvoiceId] = useState<string | null>(null);
  const [topUp, setTopUp] = useState("");
  const [topUpIns, setTopUpIns] = useState<Instructions | null>(null);
  const [cancelling, setCancelling] = useState(false);

  const apply = useCallback((r: Awaited<ReturnType<typeof apiGet<Overview>>>) => {
    setLoading(false);
    if (r.error) return void toast.error(r.error.message);
    setData(r.data);
  }, []);
  const load = useCallback(async () => apply(await apiGet<Overview>("/api/tenant/billing")), [apply]);
  useEffect(() => {
    let alive = true;
    apiGet<Overview>("/api/tenant/billing").then((r) => {
      if (alive) apply(r);
    });
    return () => {
      alive = false;
    };
  }, [apply]);

  const open = useMemo(() => data?.invoices.filter((i) => i.status === "OPEN" || i.status === "PARTIALLY_PAID") ?? [], [data]);
  const payInvoice = open.find((i) => i.id === payInvoiceId) ?? open[0];

  async function choose(planCode: string) {
    setBusy(planCode);
    const r = await apiPost<{ action: string; invoiceId?: string; status?: string; effectiveAt?: string }>("/api/tenant/billing/subscribe", { planCode });
    setBusy(null);
    if (r.error) return toast.error(r.error.message);
    if (r.data?.action === "scheduled") toast.success(`Change scheduled for ${day(r.data.effectiveAt)}.`);
    else if (r.data?.status === "PAID") toast.success("Plan activated.");
    else setPayInvoiceId(r.data?.invoiceId ?? null);
    await load();
  }
  // BIL-011: the reason survey lives in CancelSubscriptionDialog.
  function cancel() {
    setCancelling(true);
  }
  async function resume() {
    setBusy("resume");
    const r = await apiPost("/api/tenant/billing/resume", {});
    setBusy(null);
    if (r.error) return toast.error(r.error.message);
    await load();
  }
  async function startTopUp() {
    const naira = Number(topUp.replace(/,/g, ""));
    if (!Number.isFinite(naira) || naira < 1000) return toast.error("Top up at least ₦1,000.");
    setBusy("topup");
    const r = await apiPost<Instructions>("/api/tenant/billing/credit", { amountKobo: String(Math.round(naira * 100)) });
    setBusy(null);
    if (r.error) return toast.error(r.error.message);
    setTopUpIns(r.data);
  }

  if (loading) return <p className="text-sm text-muted-foreground">Loading billing…</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Billing is unavailable right now.</p>;
  const sub = data.subscription;

  return (
    <div className="space-y-6">
      {data.access?.banner && (
        <div
          role="status"
          className={
            data.access.banner.tone === "danger"
              ? "rounded-lg border border-destructive/40 bg-destructive/10 p-4"
              : "rounded-lg border border-amber-500/40 bg-amber-500/10 p-4"
          }
        >
          <p className="font-medium">{data.access.banner.title}</p>
          <p className="text-sm text-muted-foreground">{data.access.banner.body}</p>
        </div>
      )}

      {data.addonPriceRises?.length ? (
        <div role="status" className="rounded-lg border border-info-border bg-info-soft p-4 text-sm text-info-soft-foreground">
          <p className="font-medium">Add-on price changes</p>
          <ul className="mt-1 space-y-1">
            {data.addonPriceRises.map((r) => (
              <li key={`${r.addonCode}-${r.effectiveAt}`}>
                {r.addonName}: you pay {naira(r.currentPriceKobo)} per unit until {day(r.effectiveAt)}, then {naira(r.newPriceKobo)} from the first bill after that.
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-6 md:grid-cols-3">
        <Card className="md:col-span-2">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              {sub?.plan.name ?? "No plan"}
              {sub && <Badge variant={sub.status === "ACTIVE" || sub.status === "TRIALING" ? "secondary" : "destructive"}>{STATUS_LABEL[sub.status] ?? sub.status}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {sub?.status === "TRIALING" && <p>Trial ends {day(sub.trialEndsAt)}. Choose a plan any time; you keep the remaining trial days.</p>}
            {sub?.status === "ACTIVE" && (
              <p>
                {sub.cancelAtPeriodEnd ? "Ends" : "Renews"} {day(sub.currentPeriodEnd)} · {naira(sub.plan.priceKobo)} per {sub.plan.interval === "YEAR" ? "year" : "month"} + VAT
              </p>
            )}
            {sub?.status === "PAST_DUE" && <p>Pay the renewal before {day(sub.graceEndsAt)} to avoid read-only mode.</p>}
            {Boolean(sub?.scheduledChange) && <p className="text-muted-foreground">A plan change is scheduled for the next renewal.</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              {sub?.cancelAtPeriodEnd ? (
                <Button variant="outline" size="sm" onClick={resume} disabled={busy === "resume"}>
                  Keep my subscription
                </Button>
              ) : (
                sub && sub.status !== "CANCELLED" && (
                  <Button variant="ghost" size="sm" onClick={cancel}>
                    Cancel subscription
                  </Button>
                )
              )}
            </div>
            <CancelSubscriptionDialog open={cancelling} onOpenChange={setCancelling} periodEnd={sub?.status === "ACTIVE" ? sub.currentPeriodEnd : null} onDone={load} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Credit</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <p className="text-2xl font-semibold">{naira(data.creditKobo)}</p>
            <p className="text-muted-foreground">Renewals are paid from credit automatically when it covers them.</p>
            {!topUpIns ? (
              <div className="space-y-2">
                <Label htmlFor="topup">Top up (₦)</Label>
                <div className="flex gap-2">
                  <Input id="topup" inputMode="numeric" placeholder="50,000" value={topUp} onChange={(e) => setTopUp(e.target.value)} />
                  <Button onClick={startTopUp} disabled={busy === "topup"}>
                    Top up
                  </Button>
                </div>
              </div>
            ) : (
              topUpIns.transfer && (
                <div className="rounded-md border bg-muted/40 p-3" aria-live="polite">
                  <p>
                    Transfer {naira(topUpIns.transfer.amountKobo)} to <span className="font-mono font-semibold">{topUpIns.transfer.accountNumber}</span> ({topUpIns.transfer.bankName}).
                  </p>
                  <Button className="mt-2" size="sm" variant="ghost" onClick={() => { setTopUpIns(null); void load(); }}>
                    Done
                  </Button>
                </div>
              )
            )}
          </CardContent>
        </Card>
      </div>

      <CouponCard coupon={data.coupon} onDone={load} />

      {payInvoice && (
        <Card>
          <CardHeader>
            <CardTitle>
              Invoice {payInvoice.number} · {naira(payInvoice.amountDueKobo)} due
            </CardTitle>
          </CardHeader>
          <CardContent>
            <PaymentPanel key={payInvoice.id} invoice={payInvoice} creditKobo={data.creditKobo} onDone={load} />
          </CardContent>
        </Card>
      )}

      {data.entitlements && data.usage && (
        <Card>
          <CardHeader>
            <CardTitle>Usage</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            {(["stations", "trucks", "users", "clients"] as const).map((k) => {
              const limit = data.entitlements?.[k] as number | null | undefined;
              const used = data.usage?.[k] ?? 0;
              return (
                <div key={k} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span className="capitalize">{k}</span>
                    <span className="text-muted-foreground">{limit === null || limit === undefined ? `${used} · unlimited` : `${used} of ${limit}`}</span>
                  </div>
                  {typeof limit === "number" && limit > 0 && <Progress value={Math.min(100, (used / limit) * 100)} aria-label={`${k} used`} />}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {(() => {
        // SS-002: when the trial has ended (or is running out), offer the plan picked at sign-up first.
        const picked = signupPlan ? data.catalogue.plans.find((p) => p.code === signupPlan) : undefined;
        if (!picked || !sub || (sub.status !== "TRIAL_EXPIRED" && sub.status !== "TRIALING")) return null;
        return (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
            <p className="text-sm">
              {sub.status === "TRIAL_EXPIRED" ? "Your trial has ended. " : ""}At sign-up you picked <span className="font-medium">{picked.name}</span> ({naira(picked.priceKobo)} / {picked.interval === "YEAR" ? "year" : "month"} + VAT).
            </p>
            <Button size="sm" disabled={busy === picked.code} onClick={() => choose(picked.code)}>{busy === picked.code ? "Working…" : `Continue with ${picked.name}`}</Button>
          </div>
        );
      })()}

      {data.catalogue.plans.length > 0 && (
        <section aria-labelledby="plans-h" className="space-y-3">
          <h2 id="plans-h" className="text-lg font-semibold">
            Plans
          </h2>
          <div className="grid gap-4 md:grid-cols-3">
            {data.catalogue.plans.map((p) => {
              const current = sub?.plan.code === p.code && sub.status === "ACTIVE";
              const e = p.entitlements as Record<string, number | null>;
              return (
                <Card key={p.code} className={current ? "border-primary" : undefined}>
                  <CardHeader>
                    <CardTitle>{p.name}</CardTitle>
                    {signupPlan === p.code && !current ? <p className="text-xs text-muted-foreground">Picked at sign-up</p> : null}
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    <p>
                      <span className="text-2xl font-semibold">{naira(p.priceKobo)}</span>
                      <span className="text-muted-foreground"> / {p.interval === "YEAR" ? "year" : "month"} + VAT</span>
                    </p>
                    {p.description && <p className="text-muted-foreground">{p.description}</p>}
                    <ul className="space-y-1 text-muted-foreground">
                      {(["stations", "trucks", "users"] as const).map((k) => (
                        <li key={k}>
                          {e?.[k] === null || e?.[k] === undefined ? "Unlimited" : e[k]} {k}
                        </li>
                      ))}
                    </ul>
                    <Button className="w-full" variant={current ? "outline" : "default"} disabled={current || busy === p.code} onClick={() => choose(p.code)}>
                      {current ? "Current plan" : busy === p.code ? "Working…" : "Choose"}
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Invoices</CardTitle>
        </CardHeader>
        <CardContent>
          {data.invoices.length === 0 ? (
            <p className="text-sm text-muted-foreground">No invoices yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4 font-medium">Number</th>
                    <th className="py-2 pr-4 font-medium">Period</th>
                    <th className="py-2 pr-4 font-medium">Total</th>
                    <th className="py-2 pr-4 font-medium">Status</th>
                    <th className="py-2 font-medium" />
                  </tr>
                </thead>
                <tbody>
                  {data.invoices.map((i) => (
                    <tr key={i.id} className="border-t">
                      <td className="py-2 pr-4 font-mono">{i.number}</td>
                      <td className="py-2 pr-4">
                        {day(i.periodStart)} – {day(i.periodEnd)}
                      </td>
                      <td className="py-2 pr-4">{naira(i.totalKobo)}</td>
                      <td className="py-2 pr-4">{i.status === "PAID" ? `Paid ${day(i.paidAt)}` : i.status.replace("_", " ").toLowerCase()}</td>
                      <td className="space-x-2 py-2 text-right whitespace-nowrap">
                        {i.number && (
                          <a className="text-sm font-medium text-primary underline-offset-4 hover:underline" href={`/api/tenant/billing/invoices/${i.id}/pdf`} download>
                            PDF
                          </a>
                        )}
                        {(i.status === "OPEN" || i.status === "PARTIALLY_PAID") && (
                          <Button size="sm" variant="outline" onClick={() => setPayInvoiceId(i.id)}>
                            Pay
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
