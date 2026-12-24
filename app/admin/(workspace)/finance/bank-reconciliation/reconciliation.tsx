"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { ReasonDialog, StatusBadge, useConfirm } from "@/components/ds";

type Account = { id: string; scope: string; isActive: boolean; label: string };
type Suggestion = { kind: string; targetType: string; targetId: string; label: string; confidence: number; reasons: string[]; difference: number };
type Line = {
  id: string; valueDate: string; description: string; reference: string | null; amount: number; balance: number | null;
  status: "UNMATCHED" | "MATCHED" | "IGNORED"; matchKind: string | null; matchLabel: string | null; matchConfidence: number | null; note: string | null; suggestions: Suggestion[];
  category: Category | null;
};
type View = {
  account: { id: string; label: string };
  summary: Record<"UNMATCHED" | "MATCHED" | "IGNORED", { count: number; amount: number }>;
  statements: { id: string; fileName: string; periodFrom: string | null; periodTo: string | null; lineCount: number; duplicateCount: number; createdAt: string }[];
  lines: Line[];
  confidentCount: number;
};
type Status = "UNMATCHED" | "MATCHED" | "IGNORED" | "ALL";
type Category = "BANK_CHARGE" | "INTEREST" | "OWNER" | "OTHER";

/** FIN-007: what an explanation books. All but "Something else" post a journal against the bank. */
const CATEGORY: Record<Category, { label: string; hint: string }> = {
  BANK_CHARGE: { label: "Bank charge", hint: "Booked to bank and card charges (6010)." },
  INTEREST: { label: "Interest", hint: "Money in is interest income (4920); money out is interest and finance costs (6020)." },
  OWNER: { label: "Owner money", hint: "Money in is the owner putting money in (3000); money out is an owner drawing (3100). Don't use this for a drawing already recorded on the Owner drawings page." },
  OTHER: { label: "Something else", hint: "Already in the books another way (for example a supplier payment). Nothing is posted." },
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const KIND: Record<string, string> = { LODGEMENT: "Lodgement", POS_SETTLEMENT: "POS settlement", TRANSFER: "Transfer sale", CLIENT_PAYMENT: "Client payment", PAYMENT_OUT: "Payment out", OTHER: "Explained" };
const STATUS_TABS: { key: Status; label: string }[] = [
  { key: "UNMATCHED", label: "To match" },
  { key: "MATCHED", label: "Matched" },
  { key: "IGNORED", label: "Set aside" },
  { key: "ALL", label: "All" },
];

export function BankReconciliation({ accounts, canWrite }: { accounts: Account[]; canWrite: boolean }) {
  const [accountId, setAccountId] = useState(accounts.find((a) => a.isActive)?.id ?? accounts[0].id);
  const [status, setStatus] = useState<Status>("UNMATCHED");
  const [view, setView] = useState<View | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [aside, setAside] = useState<{ line: Line; action: "explain" | "ignore"; category?: Category } | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const fileRef = useRef<HTMLInputElement>(null);

  const [tick, setTick] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const key = `${accountId}|${status}|${tick}`;
  const loading = loadedKey !== key;
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    void apiGet<{ view: View | null }>(`/api/tenant/finance/bank-reconciliation?bankAccountId=${encodeURIComponent(accountId)}&status=${status}`).then((res) => {
      if (!live) return;
      setLoadedKey(key);
      if (res.error) toast.error(res.error.message);
      else setView(res.data?.view ?? null);
    });
    return () => { live = false; };
  }, [accountId, status, key]);

  async function importFile(file: File) {
    if (file.size > 3_000_000) return toast.error("The file is too large: export a shorter period.");
    const content = await file.text();
    setBusy("import");
    const res = await apiPost<{ imported: number; duplicates: number; skippedCount: number; periodFrom: string | null; periodTo: string | null }>("/api/tenant/finance/bank-statements", { bankAccountId: accountId, fileName: file.name, content });
    setBusy(null);
    if (fileRef.current) fileRef.current.value = "";
    if (res.error || !res.data) return toast.error(res.error?.message ?? "Import failed.");
    const d = res.data;
    toast.success(`${d.imported} line${d.imported === 1 ? "" : "s"} imported (${d.periodFrom ?? "?"} to ${d.periodTo ?? "?"}).${d.duplicates ? ` ${d.duplicates} already imported earlier were skipped.` : ""}${d.skippedCount ? ` ${d.skippedCount} row${d.skippedCount === 1 ? "" : "s"} couldn't be read.` : ""}`);
    setStatus("UNMATCHED");
    void load();
  }

  async function match(line: Line, s: Suggestion) {
    if (s.kind === "CLIENT_PAYMENT") {
      const ok = await confirm({ title: `Record ${naira(line.amount)} as a payment?`, description: `${s.label}. The payment goes on the client's account (debt first, any extra as wallet credit) and can only be reversed there.`, confirmLabel: "Record payment" });
      if (!ok) return;
    }
    setBusy(line.id);
    const res = await apiPost(`/api/tenant/finance/bank-reconciliation/lines/${line.id}`, { action: "match", targetType: s.targetType, targetId: s.targetId });
    setBusy(null);
    if (res.error) return toast.error(res.error.message);
    toast.success(s.kind === "LODGEMENT" ? "Matched; the lodgement is confirmed." : "Matched.");
    void load();
  }

  async function unmatch(line: Line) {
    const ok = await confirm({ title: "Undo this match?", description: line.matchKind === "LODGEMENT" ? "The line goes back to the list. The lodgement stays confirmed; dispute it on the station page if it was wrong." : line.category && line.category !== "OTHER" ? "The line goes back to the list, and its journal is reversed today." : "The line goes back to the list to be matched again.", confirmLabel: "Undo match", destructive: true });
    if (!ok) return;
    setBusy(line.id);
    const res = await apiPost(`/api/tenant/finance/bank-reconciliation/lines/${line.id}`, { action: "unmatch" });
    setBusy(null);
    if (res.error) return toast.error(res.error.message);
    void load();
  }

  async function setLineAside(reason: string) {
    if (!aside) return false;
    const res = await apiPost(`/api/tenant/finance/bank-reconciliation/lines/${aside.line.id}`, aside.action === "explain" ? { action: "explain", note: reason, category: aside.category ?? "OTHER" } : { action: aside.action, note: reason });
    if (res.error) { toast.error(res.error.message); return false; }
    void load();
    return true;
  }

  async function auto() {
    if (!view) return;
    const ok = await confirm({ title: `Apply ${view.confidentCount} confident match${view.confidentCount === 1 ? "" : "es"}?`, description: "Only lines whose best suggestion is clearly ahead (amount, date and reference agree) are matched. Lodgements are confirmed and client payments recorded, as when you match by hand.", confirmLabel: "Apply matches" });
    if (!ok) return;
    setBusy("auto");
    const res = await apiPost<{ matched: number; failed: { lineId: string; reason: string }[] }>("/api/tenant/finance/bank-reconciliation/auto", { bankAccountId: accountId });
    setBusy(null);
    if (res.error || !res.data) return toast.error(res.error?.message ?? "Failed.");
    toast.success(`${res.data.matched} matched.${res.data.failed.length ? ` ${res.data.failed.length} need a look: ${res.data.failed[0].reason}` : ""}`);
    void load();
  }

  return (
    <div className="flex flex-col gap-5">
      {confirmDialog}
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm">
          <span className="font-medium">Bank account</span>
          <select value={accountId} onChange={(e) => setAccountId(e.target.value)} className="h-9 min-w-72 rounded-md border bg-background px-2">
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.label}{a.scope === "FLEET" ? " (fleet)" : ""}{a.isActive ? "" : " (inactive)"}</option>)}
          </select>
        </label>
        {canWrite ? (
          <>
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="sr-only" id="statement-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); }} />
            <Button type="button" variant="outline" disabled={busy === "import"} aria-busy={busy === "import"} onClick={() => fileRef.current?.click()}>{busy === "import" ? "Importing…" : "Import statement (CSV)"}</Button>
            {view && view.confidentCount > 0 ? <Button type="button" disabled={busy === "auto"} onClick={auto}>Apply {view.confidentCount} confident match{view.confidentCount === 1 ? "" : "es"}</Button> : null}
          </>
        ) : null}
      </div>

      {view ? (
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {(["UNMATCHED", "MATCHED", "IGNORED"] as const).map((k) => (
            <div key={k} className="rounded-xl border bg-card p-3">
              <dt className="text-xs text-muted-foreground">{k === "UNMATCHED" ? "To match" : k === "MATCHED" ? "Matched" : "Set aside"} ({view.summary[k].count})</dt>
              <dd className={`mt-1 text-lg font-semibold tabular-nums ${k === "UNMATCHED" && view.summary[k].count > 0 ? "text-amber-700 dark:text-amber-400" : ""}`}>{naira(view.summary[k].amount)}</dd>
            </div>
          ))}
        </dl>
      ) : null}

      <nav aria-label="Line status" className="flex flex-wrap gap-2 text-sm">
        {STATUS_TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setStatus(t.key)} aria-current={t.key === status ? "page" : undefined} className={`rounded-md border px-3 py-1.5 ${t.key === status ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>{t.label}</button>
        ))}
      </nav>

      {loading && !view ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {view && view.lines.length === 0 ? (
        <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">{view.statements.length === 0 ? "No statement imported for this account yet. Export one from your bank's internet banking as CSV and import it." : status === "UNMATCHED" ? "Everything on the imported statements is matched or set aside." : "Nothing here."}</p>
      ) : null}

      {view && view.lines.length > 0 ? (
        <div className="overflow-x-auto rounded-xl border" aria-busy={loading}>
          <table className="w-full text-sm">
            <caption className="sr-only">Bank statement lines for {view.account.label}</caption>
            <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
              <tr><th className="px-3 py-2">Date</th><th className="px-3 py-2">Narration</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Match</th></tr>
            </thead>
            <tbody>
              {view.lines.map((l) => (
                <tr key={l.id} className="border-t align-top">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{l.valueDate}</td>
                  <td className="max-w-md px-3 py-2">
                    <div className="break-words">{l.description}</div>
                    {l.reference ? <div className="text-xs text-muted-foreground">Ref {l.reference}</div> : null}
                  </td>
                  <td className={`whitespace-nowrap px-3 py-2 text-right tabular-nums ${l.amount < 0 ? "text-muted-foreground" : ""}`}>{l.amount < 0 ? `−${naira(-l.amount)}` : naira(l.amount)}</td>
                  <td className="min-w-80 px-3 py-2">
                    {l.status === "UNMATCHED" ? (
                      <div className="flex flex-col gap-2">
                        {l.suggestions.length === 0 ? <span className="text-xs text-muted-foreground">{l.amount < 0 ? "No payment or owner drawing from this account fits. Explain it (bank charge, interest, owner) or set it aside." : "No suggestion. Check the lodgements, POS terminals and client codes, or explain it."}</span> : null}
                        {l.suggestions.map((s) => (
                          <div key={`${s.targetType}:${s.targetId}`} className="flex flex-wrap items-center gap-2 rounded-md border bg-background p-2">
                            <StatusBadge tone={s.confidence >= 90 ? "success" : s.confidence >= 70 ? "info" : "neutral"}>{s.confidence}%</StatusBadge>
                            <div className="min-w-0 flex-1">
                              <div className="font-medium">{KIND[s.kind] ?? s.kind}: {s.label}</div>
                              <div className="text-xs text-muted-foreground">{s.reasons.join(" · ")}</div>
                            </div>
                            {canWrite ? <Button type="button" size="sm" variant="outline" disabled={busy === l.id} onClick={() => match(l, s)}>Match</Button> : null}
                          </div>
                        ))}
                        {canWrite ? (
                          <div className="flex gap-2">
                            <label className="sr-only" htmlFor={`explain-${l.id}`}>Explain as</label>
                            <select
                              id={`explain-${l.id}`}
                              value=""
                              onChange={(e) => { const c = e.target.value as Category; if (c) setAside({ line: l, action: "explain", category: c }); }}
                              className="h-8 rounded-md border bg-background px-2 text-sm"
                            >
                              <option value="">Explain as…</option>
                              {(Object.keys(CATEGORY) as Category[]).map((c) => <option key={c} value={c}>{CATEGORY[c].label}</option>)}
                            </select>
                            <Button type="button" size="sm" variant="ghost" onClick={() => setAside({ line: l, action: "ignore" })}>Set aside…</Button>
                          </div>
                        ) : null}
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusBadge tone={l.status === "MATCHED" ? "success" : "neutral"}>{l.status === "MATCHED" ? (l.category && l.category !== "OTHER" ? CATEGORY[l.category].label : KIND[l.matchKind ?? ""] ?? "Matched") : "Set aside"}</StatusBadge>
                        <span className="min-w-0 flex-1 text-xs text-muted-foreground">{l.matchLabel ?? l.note}{l.matchConfidence ? ` (${l.matchConfidence}%)` : ""}</span>
                        {canWrite && l.matchKind !== "CLIENT_PAYMENT" ? <Button type="button" size="sm" variant="ghost" disabled={busy === l.id} onClick={() => unmatch(l)}>Undo</Button> : null}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {view && view.statements.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">Imported statements</h2>
          <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
            {view.statements.map((s) => (
              <li key={s.id}>{s.fileName}: {s.periodFrom ?? "?"} to {s.periodTo ?? "?"}, {s.lineCount} line{s.lineCount === 1 ? "" : "s"}{s.duplicateCount ? `, ${s.duplicateCount} already imported` : ""} (imported {s.createdAt.slice(0, 10)})</li>
            ))}
          </ul>
        </section>
      ) : null}

      <ReasonDialog
        open={aside !== null}
        onOpenChange={(o) => { if (!o) setAside(null); }}
        title={aside?.action === "explain" ? `${CATEGORY[aside.category ?? "OTHER"].label}: what is this line?` : "Set this line aside"}
        description={aside?.action === "explain" ? `For example: SMS alert fee, account maintenance, overdraft interest. It counts as reconciled. ${CATEGORY[aside.category ?? "OTHER"].hint}` : "For example: a reversal the bank cancelled out the same day. It stays on record but needs nothing."}
        confirmLabel={aside?.action === "explain" ? "Save" : "Set aside"}
        onConfirm={setLineAside}
      />
    </div>
  );
}
