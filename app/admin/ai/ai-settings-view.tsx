"use client";

import { useState } from "react";
import { toast } from "sonner";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

type View = {
  available: boolean;
  enabled: boolean;
  consentAt: string | null;
  briefEmail: boolean;
  monthlyBudgetUsd: number;
  spentThisMonthUsd: number;
  maxMonthlyBudgetUsd: number;
  blockedReason: string | null;
};

const REASON: Record<string, string> = {
  ai_disabled: "AI is switched off for the whole platform right now. Your brief still arrives, written from a template.",
  tenant_off: "AI is off for your workspace. Your brief is written from a template.",
  ai_paused: "OpsTrack support has paused AI for your workspace. Your brief still arrives, written from a template.",
  no_consent: "Accept the data notice to turn AI on.",
  budget_exhausted: "This month's AI budget is used up. Briefs use the template until the 1st.",
  plan_credits_exhausted: "This month's AI credits in your plan are used up. Briefs use the template until the 1st; the owner can add credits in Billing.",
};

export function AiSettingsView({ initial }: { initial: View }) {
  const [v, setV] = useState(initial);
  const [accept, setAccept] = useState(false);
  const [budget, setBudget] = useState(String(initial.monthlyBudgetUsd));
  const [busy, setBusy] = useState(false);

  async function save(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const r = await apiPatch<View>("/api/tenant/ai", body);
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    if (r.data) setV(r.data);
    toast.success(done);
  }

  return (
    <div className="space-y-4">
      {v.blockedReason ? <p className="rounded-lg border bg-muted/40 p-4 text-sm" role="status">{REASON[v.blockedReason] ?? "AI is not active."}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">What AI does here</CardTitle>
          <CardDescription>
            Each morning OpsTrack works out yesterday&apos;s numbers itself — sales, stock, approvals, unpaid deliveries. With AI on, a Claude
            model (Anthropic) turns those numbers into a short plain-English brief. AI never changes your records, never sees customer phone
            numbers or bank details, and any brief that mentions a number not in your records is thrown away and replaced by the template.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {!v.consentAt ? (
            <div className="flex items-start gap-3">
              <Checkbox id="ai-accept" checked={accept} onCheckedChange={(c) => setAccept(c === true)} />
              <Label htmlFor="ai-accept" className="font-normal leading-snug">
                I agree that daily business totals for this workspace (no personal data) are sent to Anthropic to write the brief. Anthropic does not use API data to train models.
              </Label>
            </div>
          ) : (
            <p className="text-muted-foreground">Data notice accepted on {new Date(v.consentAt).toLocaleDateString()}.</p>
          )}
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="ai-enabled">Use AI for the morning brief</Label>
            <Switch
              id="ai-enabled"
              checked={v.enabled}
              disabled={busy || !v.available || (!v.consentAt && !accept)}
              onCheckedChange={(on) => save(on ? { enabled: true, ...(v.consentAt ? {} : { acceptNotice: true }) } : { enabled: false }, on ? "AI turned on." : "AI turned off.")}
            />
          </div>
          <div className="flex items-center justify-between gap-4">
            <Label htmlFor="ai-email">E-mail me the brief each morning</Label>
            <Switch id="ai-email" checked={v.briefEmail} disabled={busy} onCheckedChange={(on) => save({ briefEmail: on }, on ? "Brief e-mails on." : "Brief e-mails off.")} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Monthly AI budget</CardTitle>
          <CardDescription>
            Spent this month: ${v.spentThisMonthUsd.toFixed(2)} of ${v.monthlyBudgetUsd.toFixed(2)}. When the cap is reached, briefs fall back to the template.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="flex items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const n = Number(budget);
              if (!Number.isFinite(n) || n < 0 || n > v.maxMonthlyBudgetUsd) return toast.error(`Enter an amount between 0 and ${v.maxMonthlyBudgetUsd}.`);
              void save({ monthlyBudgetUsd: n }, "Budget saved.");
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="ai-budget">Cap (US$)</Label>
              <Input id="ai-budget" inputMode="decimal" value={budget} onChange={(e) => setBudget(e.target.value)} className="w-32" />
            </div>
            <Button type="submit" variant="outline" disabled={busy}>Save</Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
