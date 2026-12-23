"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatMoney } from "@/lib/format";

type Row = { code: string; side: "debit" | "credit"; amount: string; label: string; source?: string; stationId?: string | null; partyType?: string | null; partyId?: string | null; productCode?: string | null; litres?: string | null; memo?: string | null };
type Account = { code: string; name: string; type: string };

const kobo = (v: string) => {
  const n = Number.parseFloat(v || "0");
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : 0;
};
const naira = (k: number) => formatMoney((k / 100).toFixed(2));

/** DM-009: review the proposed opening balances, fill in the gaps, post once. */
export function OpeningBalancesEditor({ asOf, today, initial, accounts }: { asOf: string; today: string; initial: Row[]; accounts: Account[] }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(initial);
  const [confirming, setConfirming] = useState(false);
  const [pending, setPending] = useState(false);
  const name = useMemo(() => new Map(accounts.map((a) => [a.code, a.name])), [accounts]);

  const debit = rows.filter((r) => r.side === "debit").reduce((n, r) => n + kobo(r.amount), 0);
  const credit = rows.filter((r) => r.side === "credit").reduce((n, r) => n + kobo(r.amount), 0);
  const equity = debit - credit;
  const invalid = rows.some((r) => r.amount !== "" && !/^\d{1,15}(\.\d{1,2})?$/.test(r.amount));

  const set = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const add = () => setRows((rs) => [...rs, { code: "1100", side: "debit", amount: "", label: "", memo: "" }]);
  const remove = (i: number) => setRows((rs) => rs.filter((_, j) => j !== i));

  async function post() {
    setPending(true);
    const lines = rows
      .filter((r) => kobo(r.amount) > 0)
      .map(({ code, side, amount, stationId, partyType, partyId, productCode, litres, memo, label }) => ({ code, side, amount, stationId, partyType, partyId, productCode, litres, memo: memo || label || null }));
    const res = await apiPost<{ journal: { number: number } }>("/api/tenant/ledger/opening-balances", { asOf, lines });
    setPending(false);
    setConfirming(false);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(`Opening balances posted as journal #${res.data!.journal.number}.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-end gap-3" method="get">
        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">Books start after</span>
          <input type="date" name="asOf" defaultValue={asOf} max={today} className="h-9 rounded-md border bg-background px-3" />
        </label>
        <Button type="submit" variant="outline" size="sm">Recalculate</Button>
      </form>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full text-sm">
          <caption className="sr-only">Opening balances at {asOf}</caption>
          <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-3">Balance</th>
              <th scope="col" className="p-3">Account</th>
              <th scope="col" className="p-3">Side</th>
              <th scope="col" className="p-3 text-right">Amount (₦)</th>
              <th scope="col" className="p-3"><span className="sr-only">Remove</span></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r, i) => (
              <tr key={i}>
                <td className="p-3">
                  {r.source ? (
                    <>
                      <p className="font-medium">{r.label}</p>
                      <p className="text-xs text-muted-foreground">{r.source}</p>
                    </>
                  ) : (
                    <Input aria-label="Description" value={r.memo ?? ""} placeholder="What this balance is" maxLength={200} onChange={(e) => set(i, { memo: e.target.value })} />
                  )}
                </td>
                <td className="p-3">
                  {r.source ? (
                    <span>{r.code} · {name.get(r.code)}</span>
                  ) : (
                    <select aria-label="Account" value={r.code} onChange={(e) => set(i, { code: e.target.value })} className="h-9 rounded-md border bg-background px-2">
                      {accounts.map((a) => <option key={a.code} value={a.code}>{a.code} · {a.name}</option>)}
                    </select>
                  )}
                </td>
                <td className="p-3">
                  <select aria-label="Debit or credit" value={r.side} disabled={!!r.source} onChange={(e) => set(i, { side: e.target.value as Row["side"] })} className="h-9 rounded-md border bg-background px-2 disabled:opacity-70">
                    <option value="debit">Debit</option>
                    <option value="credit">Credit</option>
                  </select>
                </td>
                <td className="p-3 text-right">
                  <Input aria-label={`Amount for ${r.label || r.memo || name.get(r.code)}`} inputMode="decimal" className="ml-auto w-40 text-right tabular-nums" value={r.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^\d.]/g, "") })} />
                </td>
                <td className="p-3 text-right">
                  <Button type="button" variant="ghost" size="sm" onClick={() => remove(i)} aria-label={`Remove ${r.label || r.memo || "line"}`}>Remove</Button>
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t bg-muted/30 text-sm">
            <tr>
              <th scope="row" colSpan={3} className="p-3 text-left font-medium">Debits / credits</th>
              <td className="p-3 text-right tabular-nums">{naira(debit)} / {naira(credit)}</td>
              <td />
            </tr>
            <tr>
              <th scope="row" colSpan={3} className="p-3 text-left font-medium">Opening balance equity (balancing figure)</th>
              <td className="p-3 text-right font-medium tabular-nums">{equity === 0 ? "—" : `${naira(Math.abs(equity))} ${equity > 0 ? "credit" : "debit"}`}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button type="button" variant="outline" size="sm" onClick={add}>Add a balance</Button>
        {confirming ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-sm">
            <span>Post these balances at {asOf}? This is done once; later corrections are journals.</span>
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)} disabled={pending}>Cancel</Button>
            <Button size="sm" onClick={post} disabled={pending}>{pending ? "Posting…" : "Post opening balances"}</Button>
          </div>
        ) : (
          <Button onClick={() => setConfirming(true)} disabled={invalid || debit + credit === 0}>Post opening balances</Button>
        )}
      </div>
    </div>
  );
}
