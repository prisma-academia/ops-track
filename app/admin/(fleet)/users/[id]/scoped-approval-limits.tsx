"use client";

import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { apiDelete, apiGet, apiPut } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { useFormat } from "@/components/format-provider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

type Row = { id: string; kind: "category" | "station"; label: string; amount: number };
type Data = { limits: Row[]; stations: Array<{ id: string; name: string }>; categories: Array<{ value: string; label: string }> };

/**
 * ID-002 follow-up: extra approval limits for one expense category or one
 * station. They add to the user's own limit: the lowest limit that matches an
 * item applies. Saving or removing asks for a fresh code (Q31).
 */
export function ScopedApprovalLimits({ userId }: { userId: string }) {
  const fmt = useFormat();
  const [data, setData] = useState<Data | null>(null);
  const [target, setTarget] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, dialog] = useConfirm();
  const base = `/api/tenant/users/${userId}/approval-limits`;

  useEffect(() => {
    let live = true;
    void apiGet<Data>(base).then((res) => {
      if (live && res.data) setData(res.data);
    });
    return () => {
      live = false;
    };
  }, [base]);

  if (!data) return null;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const [kind, value] = target.split(":");
    const n = Number(amount);
    if (!value || amount.trim() === "" || !Number.isFinite(n) || n < 0) return setError("Choose a category or station and an amount.");
    setBusy(true);
    setError(null);
    const body = kind === "category" ? { kind: "category", category: value, amount: n } : { kind: "station", stationId: value, amount: n };
    const res = await apiPut<{ limits: Row[] }>(base, body);
    setBusy(false);
    if (res.error || !res.data) return setError(res.error?.message ?? "Couldn't save.");
    setData((d) => (d ? { ...d, limits: res.data!.limits } : d));
    setTarget("");
    setAmount("");
  }

  async function remove(row: Row) {
    if (!(await confirm({ title: `Remove the limit for ${row.label}?`, description: "Their own approval limit (if any) still applies.", confirmLabel: "Remove", destructive: true }))) return;
    setBusy(true);
    setError(null);
    const res = await apiDelete<{ limits: Row[] }>(`${base}/${row.id}`);
    setBusy(false);
    if (res.error || !res.data) return setError(res.error?.message ?? "Couldn't remove.");
    setData((d) => (d ? { ...d, limits: res.data!.limits } : d));
  }

  return (
    <div className="mt-4 flex flex-col gap-3 border-t border-border/40 pt-4">
      {dialog}
      <div>
        <p className="text-sm font-medium">Limits for a category or station</p>
        <p className="text-xs text-muted-foreground">Narrow what they may approve for one expense category or one station. When several limits match, the lowest applies.</p>
      </div>
      {data.limits.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {data.limits.map((r) => (
            <li key={r.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1">
                {r.kind === "category" ? "Category" : "Station"}: <span className="font-medium">{r.label}</span>, up to {fmt.money(r.amount)}
              </span>
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void remove(r)} aria-label={`Remove the limit for ${r.label}`}>
                <Trash2 className="size-4" aria-hidden />
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-muted-foreground">None yet.</p>
      )}
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <div className="flex flex-col gap-1">
          <Label>Category or station</Label>
          <Select value={target} onValueChange={setTarget}>
            <SelectTrigger className="w-56">
              <SelectValue placeholder="Choose" />
            </SelectTrigger>
            <SelectContent>
              {data.categories.map((c) => (
                <SelectItem key={c.value} value={`category:${c.value}`}>
                  Category: {c.label}
                </SelectItem>
              ))}
              {data.stations.map((s) => (
                <SelectItem key={s.id} value={`station:${s.id}`}>
                  Station: {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="scoped-limit-amount">Up to (₦)</Label>
          <Input id="scoped-limit-amount" type="number" min={0} step="1000" inputMode="numeric" className="w-40" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <Button type="submit" variant="outline" disabled={busy || !target || amount.trim() === ""}>
          Save limit
        </Button>
      </form>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
