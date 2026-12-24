"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { StatusBadge, useConfirm } from "@/components/ds";

type Terminal = { id: string; terminalId: string; label: string | null; acquirer: string | null; settlementLagDays: number; isActive: boolean; station: { id: string; name: string }; bankAccount: { id: string; label: string } };
type Option = { id: string; name?: string; label?: string };
type Row = { key: string; stationName: string; bankAccountLabel: string; terminals: string[]; saleDate: string; expected: number; payments: number; settled: number | null; settledOn: string | null; fee: number | null; status: "SETTLED" | "AWAITING" | "OVERDUE" };
type Report = { from: string; to: string; rows: Row[]; totals: { expected: number; settled: number; fees: number; overdue: number; overdueCount: number } };

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const EMPTY = { stationId: "", bankAccountId: "", terminalId: "", label: "", acquirer: "", settlementLagDays: "1" };

export function PosTerminals({ terminals, stations, accounts, canWrite }: { terminals: Terminal[]; stations: Option[]; accounts: Option[]; canWrite: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState<Terminal | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const [tick, setTick] = useState(0);
  const loadReport = useCallback(() => setTick((t) => t + 1), []);
  useEffect(() => {
    let live = true;
    void apiGet<Report>("/api/tenant/pos-terminals/settlements").then((res) => {
      if (!live) return;
      if (res.error) toast.error(res.error.message);
      else setReport(res.data);
    });
    return () => { live = false; };
  }, [tick]);

  function open(t: Terminal | "new") {
    setEditing(t);
    setForm(t === "new" ? { ...EMPTY, stationId: stations[0]?.id ?? "", bankAccountId: accounts[0]?.id ?? "" } : { stationId: t.station.id, bankAccountId: t.bankAccount.id, terminalId: t.terminalId, label: t.label ?? "", acquirer: t.acquirer ?? "", settlementLagDays: String(t.settlementLagDays) });
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const body = { stationId: form.stationId, bankAccountId: form.bankAccountId, terminalId: form.terminalId, label: form.label || null, acquirer: form.acquirer || null, settlementLagDays: Number(form.settlementLagDays) };
    if (!body.stationId || !body.bankAccountId) return toast.error("Choose the station and the settlement account.");
    setBusy(true);
    const res = editing === "new" ? await apiPost("/api/tenant/pos-terminals", body) : await apiPatch(`/api/tenant/pos-terminals/${(editing as Terminal).id}`, body);
    setBusy(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(editing === "new" ? "Terminal registered." : "Terminal saved.");
    setEditing(null);
    router.refresh();
    void loadReport();
  }

  async function toggle(t: Terminal) {
    if (t.isActive) {
      const ok = await confirm({ title: `Take terminal ${t.terminalId} out of use?`, description: "Its takings stop being expected at the bank. Past settlements stay on record.", confirmLabel: "Take out of use", destructive: true });
      if (!ok) return;
    }
    const res = await apiPatch(`/api/tenant/pos-terminals/${t.id}`, { isActive: !t.isActive });
    if (res.error) return toast.error(res.error.message);
    router.refresh();
    void loadReport();
  }

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  return (
    <div className="flex flex-col gap-6">
      {confirmDialog}
      <section className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Register</h2>
          {canWrite ? <Button type="button" size="sm" onClick={() => open("new")} disabled={!stations.length || !accounts.length}>Add terminal</Button> : null}
        </div>
        {!accounts.length ? <p className="text-sm text-muted-foreground">Add a station bank account first: terminals settle into one.</p> : null}
        {terminals.length === 0 ? (
          <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">No terminals registered yet.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">POS terminals</caption>
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2">Terminal ID</th><th className="px-3 py-2">Station</th><th className="px-3 py-2">Settles into</th><th className="px-3 py-2">Acquirer</th><th className="px-3 py-2">Lag</th><th className="px-3 py-2">Status</th><th className="px-3 py-2"><span className="sr-only">Actions</span></th></tr>
              </thead>
              <tbody>
                {terminals.map((t) => (
                  <tr key={t.id} className="border-t">
                    <td className="px-3 py-2 font-mono">{t.terminalId}{t.label ? <span className="ml-2 font-sans text-xs text-muted-foreground">{t.label}</span> : null}</td>
                    <td className="px-3 py-2">{t.station.name}</td>
                    <td className="px-3 py-2">{t.bankAccount.label}</td>
                    <td className="px-3 py-2">{t.acquirer ?? "—"}</td>
                    <td className="px-3 py-2">T+{t.settlementLagDays}</td>
                    <td className="px-3 py-2"><StatusBadge tone={t.isActive ? "success" : "neutral"}>{t.isActive ? "In use" : "Out of use"}</StatusBadge></td>
                    <td className="px-3 py-2 text-right">
                      {canWrite ? (
                        <div className="flex justify-end gap-2">
                          <Button type="button" size="sm" variant="outline" onClick={() => open(t)}>Edit</Button>
                          <Button type="button" size="sm" variant="ghost" onClick={() => toggle(t)}>{t.isActive ? "Take out of use" : "Put back in use"}</Button>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-base font-semibold">Settlements, last 14 days</h2>
        {report ? (
          <>
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">POS takings</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{naira(report.totals.expected)}</dd></div>
              <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Reached the bank</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{naira(report.totals.settled)}</dd></div>
              <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Card fees</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{naira(report.totals.fees)}</dd></div>
              <div className="rounded-xl border bg-card p-3"><dt className="text-xs text-muted-foreground">Overdue ({report.totals.overdueCount})</dt><dd className={`mt-1 text-lg font-semibold tabular-nums ${report.totals.overdueCount ? "text-destructive" : ""}`}>{naira(report.totals.overdue)}</dd></div>
            </dl>
            {report.rows.length === 0 ? (
              <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">No POS takings recorded into a terminal&apos;s settlement account in this period.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border">
                <table className="w-full text-sm">
                  <caption className="sr-only">POS settlements by station and sale date</caption>
                  <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                    <tr><th className="px-3 py-2">Sale date</th><th className="px-3 py-2">Station · terminals</th><th className="px-3 py-2">Account</th><th className="px-3 py-2 text-right">Takings</th><th className="px-3 py-2 text-right">Settled</th><th className="px-3 py-2 text-right">Fee</th><th className="px-3 py-2">Status</th></tr>
                  </thead>
                  <tbody>
                    {report.rows.map((r) => (
                      <tr key={r.key} className="border-t">
                        <td className="whitespace-nowrap px-3 py-2 tabular-nums">{r.saleDate}</td>
                        <td className="px-3 py-2">{r.stationName} <span className="font-mono text-xs text-muted-foreground">{r.terminals.join(", ")}</span></td>
                        <td className="px-3 py-2">{r.bankAccountLabel}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{naira(r.expected)} <span className="text-xs text-muted-foreground">({r.payments})</span></td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.settled === null ? "—" : <>{naira(r.settled)} <span className="text-xs text-muted-foreground">{r.settledOn}</span></>}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.fee === null ? "—" : naira(r.fee)}</td>
                        <td className="px-3 py-2"><StatusBadge tone={r.status === "SETTLED" ? "success" : r.status === "OVERDUE" ? "danger" : "warning"}>{r.status === "SETTLED" ? "Settled" : r.status === "OVERDUE" ? "Overdue" : "Awaiting"}</StatusBadge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ) : <p className="text-sm text-muted-foreground">Loading…</p>}
      </section>

      <Dialog open={editing !== null} onOpenChange={(o) => { if (!o) setEditing(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add terminal" : "Edit terminal"}</DialogTitle>
            <DialogDescription>The terminal ID is printed at the top of every slip.</DialogDescription>
          </DialogHeader>
          <form onSubmit={save} className="space-y-3">
            <div className="space-y-1.5"><Label htmlFor="pt-id">Terminal ID</Label><Input id="pt-id" required minLength={4} maxLength={40} value={form.terminalId} onChange={set("terminalId")} /></div>
            <div className="space-y-1.5">
              <Label htmlFor="pt-station">Station</Label>
              <select id="pt-station" required value={form.stationId} onChange={set("stationId")} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                {stations.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pt-account">Settles into</Label>
              <select id="pt-account" required value={form.bankAccountId} onChange={set("bankAccountId")} className="h-9 w-full rounded-md border bg-background px-2 text-sm">
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
              </select>
            </div>
            <div className="space-y-1.5"><Label htmlFor="pt-label">Label (optional)</Label><Input id="pt-label" maxLength={80} placeholder="e.g. Shop counter" value={form.label} onChange={set("label")} /></div>
            <div className="space-y-1.5"><Label htmlFor="pt-acq">Acquirer (optional)</Label><Input id="pt-acq" maxLength={80} placeholder="Bank or processor" value={form.acquirer} onChange={set("acquirer")} /></div>
            <div className="space-y-1.5"><Label htmlFor="pt-lag">Settlement lag (days after the sale)</Label><Input id="pt-lag" type="number" min={0} max={7} required value={form.settlementLagDays} onChange={set("settlementLagDays")} /></div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancel</Button>
              <Button type="submit" disabled={busy} aria-busy={busy}>{busy ? "Saving…" : "Save"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
