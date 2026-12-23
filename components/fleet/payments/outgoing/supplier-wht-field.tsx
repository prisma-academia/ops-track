"use client";

import { useEffect, useState } from "react";
import { apiGet } from "@/lib/client/api";
import { Label } from "@/components/ui/label";

export type WhtRuleOption = { id: string; name: string; ratePercent: string; itemCode: string | null };

/** WHT on an amount at a percent rate, to the kobo (matches the server's rounding for display). */
export function whtOn(amount: number, ratePercent: string | number) {
  return Math.round(amount * Number(ratePercent)) / 100;
}

/**
 * FIN-011: choose a WHT rule (purchases) to withhold from this supplier
 * payment. The amount entered is what the payment settles; the cash paid is
 * that less the WHT, which is owed to NRS.
 */
export function SupplierWhtField({ amount, value, onChange }: { amount: number; value: string; onChange: (ruleId: string, rule: WhtRuleOption | null) => void }) {
  const [rules, setRules] = useState<WhtRuleOption[] | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<{ rules: WhtRuleOption[] }>("/api/tenant/finance/tax/rules?kind=WHT&appliesTo=PURCHASES&inForce=1").then((res) => {
      if (live) setRules(res.data?.rules ?? []);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!rules || rules.length === 0) return null;
  const chosen = rules.find((r) => r.id === value) ?? null;
  const wht = chosen && amount > 0 ? whtOn(amount, chosen.ratePercent) : 0;

  return (
    <div className="space-y-2 md:col-span-2">
      <Label htmlFor="supplier-wht">Withholding tax (WHT)</Label>
      <select
        id="supplier-wht"
        value={value}
        onChange={(e) => onChange(e.target.value, rules.find((r) => r.id === e.target.value) ?? null)}
        className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
      >
        <option value="">No WHT</option>
        {rules.map((r) => (
          <option key={r.id} value={r.id}>{r.name} · {Number(r.ratePercent)}%</option>
        ))}
      </select>
      {chosen ? (
        <p className="text-xs text-muted-foreground">
          ₦{wht.toLocaleString("en-NG", { minimumFractionDigits: 2 })} is withheld and owed to NRS; the supplier is paid ₦{Math.max(0, amount - wht).toLocaleString("en-NG", { minimumFractionDigits: 2 })} in cash. The order is settled by the full amount.
        </p>
      ) : null}
    </div>
  );
}
