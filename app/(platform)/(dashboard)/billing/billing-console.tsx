"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost, apiPatch, apiDelete } from "@/lib/client/api";
import { CouponsCard, InvoicesCard, PaymentsCard } from "./billing-ops";
import { SettlementsCard } from "./settlements-card";
import { RevenueCard } from "./revenue-card";
import { formatNaira } from "@/lib/billing/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { ReasonDialog } from "@/components/ds/reason-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Version = { id: string; version: number; interval: string; priceKobo: string; trialDays: number; entitlements: Record<string, unknown>; status: string };
type Plan = { code: string; name: string; status: string; versions: Version[] };
type Addon = { code: string; name: string; unitPriceKobo: string; entitlementKey: string; status: string };
type AddonPriceChange = { id: string; addonCode: string; addonName: string; oldPriceKobo: string; newPriceKobo: string; effectiveAt: string; subscribersNotified: number; createdAt: string };
type PriceChangeResult = { raised: boolean; subscribersNotified: number; effectiveAt: string | null } | null;
type Exception = {
  id: string;
  type: string;
  receivedAt: string;
  processed: boolean;
  attempts: number;
  lastError: string | null;
  transaction: { reference?: string; status?: string; amountReceivedKobo?: number } | null;
};
type Overview = {
  selfServeEnabled: boolean;
  yusrConfigured: boolean;
  yusrMode: string | null;
  metrics: {
    subscriptionsByStatus: Record<string, number>;
    mrrKobo: string;
    openInvoices: number;
    outstandingKobo: string;
    collected30dKobo: string;
    trialsEndingIn7Days: number;
    openExceptions: number;
  };
  exceptions: Exception[];
  catalogue: { plans: Plan[]; addons: Addon[]; addonPriceChanges?: AddonPriceChange[] };
  deadEvents: Array<{ id: string; type: string; tenantId: string | null; attempts: number; lastError: string | null; occurredAt: string }>;
};

const naira = (k: string | number | null | undefined) => (k === null || k === undefined ? "—" : formatNaira(BigInt(k)));
const toKobo = (nairaText: string) => {
  const n = Number(nairaText.replace(/,/g, ""));
  return Number.isFinite(n) ? String(Math.round(n * 100)) : null;
};

/** Q6: the add-on price form (was window.prompt). `onSave` returns true when the price was saved. */
function AddonPriceDialog({ addon, onOpenChange, onSave }: { addon: Addon | null; onOpenChange: (open: boolean) => void; onSave: (a: Addon, kobo: string) => Promise<boolean> }) {
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const kobo = price.trim() ? toKobo(price) : null;
  const valid = kobo !== null && BigInt(kobo) >= BigInt(0);
  const rise = addon && valid ? BigInt(kobo!) > BigInt(addon.unitPriceKobo) : false;
  async function save() {
    if (!addon || !valid) return;
    setBusy(true);
    const done = await onSave(addon, kobo!);
    setBusy(false);
    if (done) {
      setPrice("");
      onOpenChange(false);
    }
  }
  return (
    <Dialog open={addon !== null} onOpenChange={(o) => (!busy ? onOpenChange(o) : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Set the price of {addon?.name}</DialogTitle>
          <DialogDescription>Now {naira(addon?.unitPriceKobo)} per unit per billing period, VAT excluded.</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Label htmlFor="addon-price">New price (naira)</Label>
          <Input id="addon-price" inputMode="decimal" autoFocus value={price} onChange={(e) => setPrice(e.target.value)} placeholder="e.g. 5000" />
          {price.trim() && !valid ? <p className="text-xs text-destructive">Enter an amount in naira, for example 5000 or 4999.50.</p> : null}
          {rise ? (
            <p className="text-xs text-muted-foreground">
              This is a rise. New subscribers pay it now. Every workspace that has this add-on (also in a scheduled change or an unpaid invoice) is told today and keeps the current price for 30 days.
            </p>
          ) : valid ? (
            <p className="text-xs text-muted-foreground">A lower or equal price applies to everyone at once. Nobody is notified.</p>
          ) : null}
          <DialogFooter className="mt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={!valid || busy}>
              {busy ? "Saving…" : rise ? "Continue" : "Save price"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-lg border p-4">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function NewVersionForm({ plan, onDone }: { plan: Plan; onDone: () => void }) {
  const latest = plan.versions[0];
  const [price, setPrice] = useState("");
  const [interval, setInterval] = useState(latest?.interval ?? "MONTH");
  const [ent, setEnt] = useState(JSON.stringify(latest?.entitlements ?? {}, null, 0));
  const [busy, setBusy] = useState(false);
  async function submit(activate: boolean) {
    const kobo = toKobo(price);
    if (!kobo) return toast.error("Enter a price in naira.");
    let entitlements: unknown;
    try {
      entitlements = JSON.parse(ent);
    } catch {
      return toast.error("Entitlements must be JSON.");
    }
    setBusy(true);
    const r = await apiPost(`/api/platform/billing/plans/${plan.code}/versions`, { priceKobo: kobo, interval, trialDays: latest?.trialDays ?? 14, entitlements, activate });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success(activate ? "New price is live for new subscribers." : "Draft saved.");
    setPrice("");
    onDone();
  }
  return (
    <div className="mt-3 grid gap-2 rounded-md border bg-muted/30 p-3 sm:grid-cols-[1fr_auto_2fr_auto]">
      <div>
        <Label htmlFor={`p-${plan.code}`}>New price (₦)</Label>
        <Input id={`p-${plan.code}`} inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="25,000" />
      </div>
      <div>
        <Label htmlFor={`i-${plan.code}`}>Interval</Label>
        <select id={`i-${plan.code}`} className="h-9 rounded-md border bg-background px-2 text-sm" value={interval} onChange={(e) => setInterval(e.target.value)}>
          <option value="MONTH">Monthly</option>
          <option value="YEAR">Yearly</option>
        </select>
      </div>
      <div>
        <Label htmlFor={`e-${plan.code}`}>Entitlements (JSON, null = unlimited)</Label>
        <Input id={`e-${plan.code}`} className="font-mono text-xs" value={ent} onChange={(e) => setEnt(e.target.value)} />
      </div>
      <div className="flex items-end gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => submit(false)}>
          Save draft
        </Button>
        <Button size="sm" disabled={busy} onClick={() => submit(true)}>
          Publish
        </Button>
      </div>
    </div>
  );
}

type Policy = { trialDays: number; graceDays: number; trialExpiredCancelDays: number; suspendedCancelDays: number; captureGraceHours: number };

const POLICY_FIELDS: Array<{ key: keyof Policy; label: string; hint: string }> = [
  { key: "trialDays", label: "Trial length (days)", hint: "New self-serve workspaces" },
  { key: "graceDays", label: "Grace after a missed renewal (days)", hint: "Full access while we chase payment" },
  { key: "trialExpiredCancelDays", label: "Expired trial kept (days)", hint: "Read-only, then cancelled" },
  { key: "suspendedCancelDays", label: "Suspended kept (days)", hint: "Then cancelled" },
  { key: "captureGraceHours", label: "Forecourt grace when suspended (hours)", hint: "Sales/dips can still be captured" },
];

function PolicyCard({ canWrite }: { canWrite: boolean }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    apiGet<Policy>("/api/platform/billing/policy").then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      if (r.data) {
        setPolicy(r.data);
        setDraft(Object.fromEntries(Object.entries(r.data).map(([k, v]) => [k, String(v)])));
      }
    });
    return () => {
      alive = false;
    };
  }, []);
  async function save() {
    const body = Object.fromEntries(POLICY_FIELDS.map((f) => [f.key, Number(draft[f.key])]));
    if (Object.values(body).some((v) => !Number.isInteger(v) || v < 0)) return toast.error("Use whole numbers.");
    setBusy(true);
    const r = await apiPatch<Policy>("/api/platform/billing/policy", body);
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Rules saved. They apply to new trials and the next billing run.");
    if (r.data) setPolicy(r.data);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Trial &amp; grace rules</CardTitle>
      </CardHeader>
      <CardContent>
        {!policy ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : (
          <form
            className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {POLICY_FIELDS.map((f) => (
              <div key={f.key} className="grid gap-1">
                <Label htmlFor={`policy-${f.key}`}>{f.label}</Label>
                <Input
                  id={`policy-${f.key}`}
                  inputMode="numeric"
                  disabled={!canWrite}
                  value={draft[f.key] ?? ""}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                />
                <span className="text-xs text-muted-foreground">{f.hint}</span>
              </div>
            ))}
            {canWrite && (
              <div className="flex items-end">
                <Button type="submit" disabled={busy}>
                  Save rules
                </Button>
              </div>
            )}
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function TenantTools({ canWrite, plans }: { canWrite: boolean; plans: Plan[] }) {
  const giftable = plans.filter((p) => p.status === "ACTIVE" && p.code !== "trial" && p.code !== "legacy");
  const [tenantId, setTenantId] = useState("");
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [days, setDays] = useState("7");
  const [trialDays, setTrialDays] = useState("14");
  const [giftCode, setGiftCode] = useState("");
  const [giftMonths, setGiftMonths] = useState("1");
  const [amount, setAmount] = useState("");
  const [couponCode, setCouponCode] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const id = () => encodeURIComponent(tenantId.trim());
  async function look() {
    const r = await apiGet<Record<string, unknown>>(`/api/platform/billing/tenants/${id()}`);
    if (r.error) return toast.error(r.error.message);
    setDetail(r.data);
  }
  async function run(path: string, body: Record<string, unknown>, done: string) {
    if (note.trim().length < 5) return toast.error("Give a reason (5+ characters); it is kept in the audit log.");
    setBusy(true);
    const r = await apiPost<{ outcome?: string }>(`/api/platform/billing/tenants/${id()}/${path}`, { ...body, ...(path === "credit" ? { note } : { reason: note }) });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    // CON-004: large credits and strong coupons wait for a second staff member (Approvals).
    if (r.data?.outcome === "approval_requested") toast.success("Sent for approval. A different staff member has to approve it on the Approvals page.");
    else toast.success(done);
    await look();
  }
  function credit() {
    const kobo = amount.trim().startsWith("-") ? `-${toKobo(amount.trim().slice(1))}` : toKobo(amount);
    if (!kobo || kobo === "-null") return toast.error("Enter an amount in naira (negative to remove).");
    void run("credit", { amountKobo: kobo }, "Credit adjusted.");
  }
  async function endCoupon() {
    if (note.trim().length < 5) return toast.error("Give a reason (5+ characters); it is kept in the audit log.");
    setBusy(true);
    const r = await apiDelete(`/api/platform/billing/tenants/${id()}/coupon`, { reason: note });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Coupon removed. Invoices already issued keep their discount.");
    await look();
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workspace billing</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex gap-2">
          <Input aria-label="Tenant ID" placeholder="Tenant ID" value={tenantId} onChange={(e) => setTenantId(e.target.value)} />
          <Button variant="outline" onClick={look} disabled={!tenantId.trim()}>
            Look up
          </Button>
        </div>
        {detail && (
          <>
            <pre className="max-h-72 overflow-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(detail, null, 2)}</pre>
            {canWrite && (
              <div className="space-y-3">
                <div className="grid gap-1">
                  <Label htmlFor="tools-reason">Reason (kept in the audit log)</Label>
                  <Input id="tools-reason" placeholder="e.g. Pilot partner, outage on 12 Dec, sales promise" value={note} onChange={(e) => setNote(e.target.value)} />
                </div>
                <div className="grid gap-3 md:grid-cols-2">
                  <fieldset className="rounded-md border p-3 space-y-2" disabled={busy}>
                    <legend className="px-1 text-sm font-medium">Extend</legend>
                    <p className="text-xs text-muted-foreground">Adds days to the current trial or paid period.</p>
                    <div className="flex gap-2">
                      <Input aria-label="Days to extend" className="w-24" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
                      <Button variant="outline" onClick={() => run("extend", { days: Number(days) }, "Extended.")}>Extend days</Button>
                    </div>
                  </fieldset>
                  <fieldset className="rounded-md border p-3 space-y-2" disabled={busy}>
                    <legend className="px-1 text-sm font-medium">Fresh trial</legend>
                    <p className="text-xs text-muted-foreground">Starts a new trial (not for paying workspaces).</p>
                    <div className="flex gap-2">
                      <Input aria-label="Trial days" className="w-24" inputMode="numeric" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} />
                      <Button variant="outline" onClick={() => run("trial", { days: Number(trialDays) }, "Trial started.")}>Start trial</Button>
                    </div>
                  </fieldset>
                  <fieldset className="rounded-md border p-3 space-y-2" disabled={busy}>
                    <legend className="px-1 text-sm font-medium">Gift a plan</legend>
                    <p className="text-xs text-muted-foreground">Free months on a plan; normal billing resumes after.</p>
                    <div className="flex flex-wrap gap-2">
                      <select
                        aria-label="Plan to gift"
                        className="h-9 rounded-md border bg-background px-2 text-sm"
                        value={giftCode}
                        onChange={(e) => setGiftCode(e.target.value)}
                      >
                        <option value="">Choose plan…</option>
                        {giftable.map((p) => (
                          <option key={p.code} value={p.code}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                      <Input aria-label="Months" className="w-20" inputMode="numeric" value={giftMonths} onChange={(e) => setGiftMonths(e.target.value)} />
                      <Button
                        variant="outline"
                        onClick={() => (giftCode ? run("gift", { planCode: giftCode, months: Number(giftMonths) }, "Plan gifted.") : toast.error("Choose a plan."))}
                      >
                        Gift
                      </Button>
                    </div>
                  </fieldset>
                  <fieldset className="rounded-md border p-3 space-y-2" disabled={busy}>
                    <legend className="px-1 text-sm font-medium">Credit</legend>
                    <p className="text-xs text-muted-foreground">Naira credit used on the next invoices (negative removes). ₦100,000 or more, either way, needs a second staff member to approve.</p>
                    <div className="flex gap-2">
                      <Input aria-label="Credit in naira" className="w-32" placeholder="₦ ±" value={amount} onChange={(e) => setAmount(e.target.value)} />
                      <Button variant="outline" onClick={credit}>Adjust credit</Button>
                    </div>
                  </fieldset>
                  <fieldset className="rounded-md border p-3 space-y-2" disabled={busy}>
                    <legend className="px-1 text-sm font-medium">Coupon</legend>
                    <p className="text-xs text-muted-foreground">Discounts the next subscription or renewal invoices. One active coupon per workspace. Coupons of 50% or more, ₦50,000 or more, or forever need a second staff member to approve.</p>
                    <div className="flex flex-wrap gap-2">
                      <Input aria-label="Coupon code" className="w-36 font-mono" placeholder="CODE" value={couponCode} onChange={(e) => setCouponCode(e.target.value.toUpperCase())} />
                      <Button variant="outline" onClick={() => (couponCode.trim() ? run("coupon", { code: couponCode.trim() }, "Coupon applied.") : toast.error("Enter a coupon code."))}>
                        Apply
                      </Button>
                      <Button variant="ghost" onClick={endCoupon}>
                        Remove active
                      </Button>
                    </div>
                  </fieldset>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function BillingConsole({ canWrite }: { canWrite: boolean }) {
  const [data, setData] = useState<Overview | null>(null);
  const apply = useCallback((r: Awaited<ReturnType<typeof apiGet<Overview>>>) => {
    if (r.error) return void toast.error(r.error.message);
    setData(r.data);
  }, []);
  const load = useCallback(async () => apply(await apiGet<Overview>("/api/platform/billing")), [apply]);
  useEffect(() => {
    let alive = true;
    apiGet<Overview>("/api/platform/billing").then((r) => {
      if (alive) apply(r);
    });
    return () => {
      alive = false;
    };
  }, [apply]);
  const [confirm, confirmDialog] = useConfirm();
  const [pricing, setPricing] = useState<Addon | null>(null);
  const [reviewing, setReviewing] = useState<Exception | null>(null);

  if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const m = data.metrics;

  async function act(url: string, body: unknown, done: string, method: "post" | "patch" = "post") {
    const r = method === "post" ? await apiPost(url, body) : await apiPatch(url, body);
    if (r.error) return toast.error(r.error.message);
    toast.success(done);
    await load();
  }

  /** Q6: a rise is announced to current holders and reaches them after 30 days. */
  async function setAddonPrice(a: Addon, kobo: string): Promise<boolean> {
    if (BigInt(kobo) > BigInt(a.unitPriceKobo)) {
      const ok = await confirm({
        title: `Raise ${a.name} to ${naira(kobo)}?`,
        description:
          "New subscribers pay the new price now. Every workspace that already has this add-on (including in a scheduled downgrade or an unpaid invoice) is e-mailed today and keeps the current price for 30 days.",
        confirmLabel: "Raise price and notify",
      });
      if (!ok) return false;
    }
    const r = await apiPatch<{ priceChange: PriceChangeResult }>(`/api/platform/billing/addons/${a.code}`, { unitPriceKobo: kobo });
    if (r.error) {
      toast.error(r.error.message);
      return false;
    }
    const pc = r.data?.priceChange;
    toast.success(
      pc?.raised
        ? `Price raised. ${pc.subscribersNotified} workspace${pc.subscribersNotified === 1 ? "" : "s"} notified; they pay it from ${pc.effectiveAt ? new Date(pc.effectiveAt).toDateString() : "30 days on"}.`
        : "Price updated.",
    );
    await load();
    return true;
  }

  return (
    <div className="space-y-6">
      {confirmDialog}
      <AddonPriceDialog addon={pricing} onOpenChange={(o) => !o && setPricing(null)} onSave={setAddonPrice} />
      <ReasonDialog
        open={reviewing !== null}
        onOpenChange={(o) => !o && setReviewing(null)}
        title="Mark this payment exception reviewed"
        description={`Say what you did about ${reviewing?.transaction?.reference ?? reviewing?.type ?? "it"} (refund, manual credit, contacted the workspace). Recorded in the audit log.`}
        confirmLabel="Mark reviewed"
        onConfirm={async (note) => {
          if (!reviewing) return false;
          const r = await apiPost(`/api/platform/billing/webhooks/${reviewing.id}/ack`, { note });
          if (r.error) {
            toast.error(r.error.message);
            return false;
          }
          toast.success("Marked reviewed.");
          await load();
          return true;
        }}
      />
      <div className="flex flex-wrap gap-2 text-sm">
        <Badge variant={data.selfServeEnabled ? "secondary" : "outline"}>Self-serve billing {data.selfServeEnabled ? "on" : "off"}</Badge>
        <Badge variant={data.yusrConfigured ? "secondary" : "destructive"}>Yusr {data.yusrConfigured ? `configured (${data.yusrMode})` : "not configured"}</Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="MRR (ex VAT)" value={naira(m.mrrKobo)} />
        <Stat label="Collected 30 d" value={naira(m.collected30dKobo)} />
        <Stat label="Outstanding" value={naira(m.outstandingKobo)} />
        <Stat label="Open invoices" value={m.openInvoices} />
        <Stat label="Trials ending ≤7 d" value={m.trialsEndingIn7Days} />
        <Stat label="Exceptions" value={m.openExceptions} />
      </div>
      <p className="text-sm text-muted-foreground">
        {Object.entries(m.subscriptionsByStatus)
          .map(([k, v]) => `${k.replace("_", " ").toLowerCase()}: ${v}`)
          .join(" · ") || "No subscriptions yet."}
      </p>

      <Card>
        <CardHeader>
          <CardTitle>Payment exceptions</CardTitle>
        </CardHeader>
        <CardContent>
          {data.exceptions.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing needs attention.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Received</th>
                    <th className="py-2 pr-3 font-medium">Event</th>
                    <th className="py-2 pr-3 font-medium">Reference</th>
                    <th className="py-2 pr-3 font-medium">Problem</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {data.exceptions.map((e) => (
                    <tr key={e.id} className="border-t align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">{new Date(e.receivedAt).toLocaleString()}</td>
                      <td className="py-2 pr-3">{e.type}</td>
                      <td className="py-2 pr-3 font-mono text-xs">{e.transaction?.reference ?? "—"}</td>
                      <td className="py-2 pr-3">{e.processed ? "Needs review (late / reversed / money on a closed invoice)" : `Failed ×${e.attempts}: ${e.lastError ?? ""}`}</td>
                      <td className="py-2 text-right whitespace-nowrap">
                        {canWrite && !e.processed && (
                          <Button size="sm" variant="outline" onClick={() => act(`/api/platform/billing/webhooks/${e.id}/retry`, {}, "Re-processed.")}>
                            Retry
                          </Button>
                        )}
                        {canWrite && e.processed && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => setReviewing(e)}
                          >
                            Mark reviewed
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

      {data.deadEvents.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Undelivered notices</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="space-y-2 text-sm">
              {data.deadEvents.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 first:border-0 first:pt-0">
                  <span>
                    <span className="font-mono text-xs">{e.type}</span> · {new Date(e.occurredAt).toLocaleString()} · failed ×{e.attempts}
                    {e.lastError ? <span className="block text-xs text-muted-foreground">{e.lastError}</span> : null}
                  </span>
                  {canWrite && (
                    <Button size="sm" variant="outline" onClick={() => act(`/api/platform/billing/outbox/${e.id}/requeue`, {}, "Queued again.")}>
                      Retry
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Plans &amp; prices</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <p className="text-sm text-muted-foreground">
            Prices are immutable versions. Publishing a new version applies to new subscriptions; existing subscribers keep their price until you move them.
          </p>
          {data.catalogue.plans.map((p) => (
            <div key={p.code} className="rounded-lg border p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">
                  {p.name} <span className="font-mono text-xs text-muted-foreground">{p.code}</span>
                </p>
                <div className="flex items-center gap-2">
                  <Badge variant={p.status === "ACTIVE" ? "secondary" : "outline"}>{p.status.toLowerCase()}</Badge>
                  {canWrite && p.code !== "trial" && p.code !== "legacy" && (
                    <Button size="sm" variant="ghost" onClick={() => act(`/api/platform/billing/plans/${p.code}`, { status: p.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" }, "Plan updated.", "patch")}>
                      {p.status === "ACTIVE" ? "Withdraw" : "Offer to tenants"}
                    </Button>
                  )}
                </div>
              </div>
              <ul className="mt-2 space-y-1 text-sm">
                {p.versions.map((v) => (
                  <li key={v.id} className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs">v{v.version}</span>
                    <span className="tabular-nums">{naira(v.priceKobo)}</span>
                    <span className="text-muted-foreground">/{v.interval === "YEAR" ? "yr" : "mo"}</span>
                    <Badge variant={v.status === "ACTIVE" ? "secondary" : "outline"}>{v.status.toLowerCase()}</Badge>
                    {canWrite && v.status === "DRAFT" && (
                      <Button size="sm" variant="ghost" onClick={() => act(`/api/platform/billing/versions/${v.id}`, {}, "Version is live.")}>
                        Publish
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {canWrite && p.code !== "legacy" && <NewVersionForm plan={p} onDone={load} />}
            </div>
          ))}
          <div className="rounded-lg border p-4">
            <p className="mb-2 font-medium">Add-ons</p>
            <ul className="space-y-2 text-sm">
              {data.catalogue.addons.map((a) => (
                <li key={a.code} className="flex flex-wrap items-center gap-2">
                  <span>{a.name}</span>
                  <span className="tabular-nums text-muted-foreground">{naira(a.unitPriceKobo)}</span>
                  <Badge variant={a.status === "ACTIVE" ? "secondary" : "outline"}>{a.status.toLowerCase()}</Badge>
                  {canWrite && (
                    <>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setPricing(a)}
                      >
                        Set price
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => act(`/api/platform/billing/addons/${a.code}`, { status: a.status === "ACTIVE" ? "ARCHIVED" : "ACTIVE" }, "Add-on updated.", "patch")}>
                        {a.status === "ACTIVE" ? "Withdraw" : "Offer"}
                      </Button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {data.catalogue.addonPriceChanges?.length ? (
              <div className="mt-4 border-t pt-3">
                <p className="mb-2 text-xs font-medium text-muted-foreground">Price rises (existing subscribers pay them from the date shown)</p>
                <ul className="space-y-1 text-xs">
                  {data.catalogue.addonPriceChanges.map((c) => (
                    <li key={c.id} className="flex flex-wrap gap-2">
                      <span>{c.addonName}</span>
                      <span className="tabular-nums text-muted-foreground">
                        {naira(c.oldPriceKobo)} → {naira(c.newPriceKobo)}
                      </span>
                      <span className="text-muted-foreground">
                        from {new Date(c.effectiveAt).toDateString()} · {c.subscribersNotified} notified
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </CardContent>
      </Card>

      <RevenueCard />

      <InvoicesCard canWrite={canWrite} />

      <PaymentsCard />

      <SettlementsCard canWrite={canWrite} />

      <CouponsCard canWrite={canWrite} plans={data.catalogue.plans} />

      <PolicyCard canWrite={canWrite} />

      <TenantTools canWrite={canWrite} plans={data?.catalogue.plans ?? []} />
    </div>
  );
}
