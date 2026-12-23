"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Account = { id: string; code: string; name: string; type: string; externalCode: string | null; isActive: boolean; lines: number };

const KINDS = [
  { key: "journal", label: "Journal", help: "Every journal line in the month: date, number, source, account, debit, credit, station and party." },
  { key: "trial-balance", label: "Trial balance", help: "Debit and credit totals per account up to the last day of the month." },
  { key: "chart", label: "Chart of accounts", help: "Every account with its type and your accountant's code." },
] as const;

export function AccountingExports({ accounts, defaultPeriod, canMap }: { accounts: Account[]; defaultPeriod: string; canMap: boolean }) {
  const router = useRouter();
  const [period, setPeriod] = useState(defaultPeriod);
  const [codes, setCodes] = useState<Record<string, string>>(() => Object.fromEntries(accounts.map((a) => [a.id, a.externalCode ?? ""])));
  const [saving, setSaving] = useState(false);
  const dirty = useMemo(() => accounts.filter((a) => (codes[a.id] ?? "").trim() !== (a.externalCode ?? "")), [accounts, codes]);

  const href = (kind: string, format: "csv" | "xlsx") => `/api/tenant/finance/exports?kind=${kind}&period=${encodeURIComponent(period)}&format=${format}`;

  async function saveMapping() {
    setSaving(true);
    const res = await apiPatch<{ changed: number }>("/api/tenant/finance/account-mapping", { mappings: dirty.map((a) => ({ accountId: a.id, externalCode: (codes[a.id] ?? "").trim() || null })) });
    setSaving(false);
    if (res.error) return toast.error(res.error.message);
    toast.success(`${res.data?.changed ?? 0} account code${res.data?.changed === 1 ? "" : "s"} saved.`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-3">
        <label className="flex w-fit flex-col gap-1 text-sm">
          <span className="font-medium">Month</span>
          <Input type="month" value={period} max={defaultPeriod} onChange={(e) => setPeriod(e.target.value)} className="w-44" />
        </label>
        <ul className="grid gap-3 sm:grid-cols-3">
          {KINDS.map((k) => (
            <li key={k.key} className="flex flex-col gap-2 rounded-xl border bg-card p-4">
              <h2 className="font-semibold">{k.label}</h2>
              <p className="flex-1 text-sm text-muted-foreground">{k.help}</p>
              <div className="flex gap-2">
                <Button asChild size="sm" variant="outline"><a href={href(k.key, "csv")} download>CSV</a></Button>
                <Button asChild size="sm" variant="outline"><a href={href(k.key, "xlsx")} download>Excel</a></Button>
              </div>
            </li>
          ))}
        </ul>
        {accounts.length === 0 ? <p className="text-sm text-muted-foreground">Nothing has been posted to the ledger yet, so the exports are empty. The chart of accounts is created with the first posting.</p> : null}
      </section>

      {accounts.length > 0 ? (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Account mapping</h2>
            {canMap ? <Button type="button" size="sm" disabled={!dirty.length || saving} aria-busy={saving} onClick={saveMapping}>{saving ? "Saving…" : dirty.length ? `Save ${dirty.length} change${dirty.length === 1 ? "" : "s"}` : "Saved"}</Button> : <span className="text-xs text-muted-foreground">Only the owner can change the mapping.</span>}
          </div>
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <caption className="sr-only">Ledger accounts and the accountant&apos;s codes</caption>
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2">Code</th><th className="px-3 py-2">Account</th><th className="px-3 py-2">Type</th><th className="px-3 py-2 text-right">Lines</th><th className="px-3 py-2">Accountant&apos;s code</th></tr>
              </thead>
              <tbody>
                {accounts.map((a) => (
                  <tr key={a.id} className={`border-t ${a.isActive ? "" : "text-muted-foreground"}`}>
                    <td className="px-3 py-2 font-mono">{a.code}</td>
                    <td className="px-3 py-2">{a.name}</td>
                    <td className="px-3 py-2">{a.type}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{a.lines}</td>
                    <td className="px-3 py-2">
                      {canMap ? (
                        <Input aria-label={`Accountant's code for ${a.code} ${a.name}`} maxLength={40} value={codes[a.id] ?? ""} onChange={(e) => setCodes((c) => ({ ...c, [a.id]: e.target.value }))} className="h-8 w-40" />
                      ) : (a.externalCode ?? "—")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}
    </div>
  );
}
