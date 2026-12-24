"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPut } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TENANT_MFA_POLICIES, TENANT_MFA_POLICY_LABELS, type TenantMfaPolicy } from "@/lib/auth/tenant-mfa-policy";

type Coverage = { policy: TenantMfaPolicy; graceDays: number; staff: number; enrolled: number; mustEnrol: number; overdue: number };

/**
 * Q5: the owner chooses who must use two-step sign-in in the workspace
 * (owners by default). Changing it asks for a fresh code (Q31). People the
 * policy newly covers see the set-up prompt on their next page.
 */
export function MfaPolicyCard() {
  const [data, setData] = useState<Coverage | null>(null);
  const [choice, setChoice] = useState<TenantMfaPolicy | null>(null);
  const [grace, setGrace] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, dialog] = useConfirm();

  useEffect(() => {
    let live = true;
    void apiGet<Coverage>("/api/tenant/mfa/policy").then((res) => {
      if (!live || !res.data) return;
      setData(res.data);
      setChoice(res.data.policy);
      setGrace(String(res.data.graceDays));
    });
    return () => {
      live = false;
    };
  }, []);

  if (!data || !choice) return null;
  const graceDays = /^\d+$/.test(grace.trim()) ? Number(grace.trim()) : NaN;
  const graceValid = Number.isInteger(graceDays) && graceDays >= 0 && graceDays <= 90;
  const changed = choice !== data.policy || (graceValid && graceDays !== data.graceDays);

  async function save() {
    if (!choice || !graceValid || !data) return;
    if (graceDays === 0 && data.graceDays !== 0 && !(await confirm({ title: "Block changes at once?", description: "With 0 days, people the policy covers who have not set up two-step sign-in can only look around until they do.", confirmLabel: "Use 0 days" }))) return;
    if (choice === "optional" && !(await confirm({ title: "Make two-step sign-in optional for owners?", description: "Owners could then sign in with a password alone. This is not recommended.", confirmLabel: "Make optional", destructive: true }))) return;
    setPending(true);
    setError(null);
    const res = await apiPut<Coverage>("/api/tenant/mfa/policy", { policy: choice, graceDays });
    setPending(false);
    if (res.error) return setError(res.error.message);
    if (res.data) {
      setData(res.data);
      toast.success(res.data.mustEnrol ? `Saved. ${res.data.mustEnrol} ${res.data.mustEnrol === 1 ? "person" : "people"} will be asked to set it up.` : "Saved.");
    }
  }

  return (
    <Card>
      {dialog}
      <CardHeader>
        <CardTitle className="text-base">Two-step sign-in for the workspace</CardTitle>
        <CardDescription>
          {data.enrolled} of {data.staff} active staff have it on{data.mustEnrol ? `; ${data.mustEnrol} still have to set it up` : ""}
          {data.overdue ? ` (${data.overdue} past their deadline: they can look around but not change anything until they do)` : ""}. People the policy covers get{" "}
          {data.graceDays} {data.graceDays === 1 ? "day" : "days"} to set it up, with a banner showing the deadline; changing the policy restarts that time.
          The mobile app does not ask for the code yet, so app sign-in is not blocked.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex flex-col gap-2">
          <Label>Who must use it</Label>
          <Select value={choice} onValueChange={(v) => setChoice(v as TenantMfaPolicy)}>
            <SelectTrigger className="sm:w-96"><SelectValue /></SelectTrigger>
            <SelectContent>
              {TENANT_MFA_POLICIES.map((p) => (
                <SelectItem key={p} value={p}>{TENANT_MFA_POLICY_LABELS[p]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="mfa-grace-days">Days to set it up</Label>
          <Input id="mfa-grace-days" type="number" min={0} max={90} step={1} inputMode="numeric" className="sm:w-32" value={grace} onChange={(e) => setGrace(e.target.value)} aria-invalid={!graceValid} />
        </div>
        <Button disabled={pending || !graceValid || !changed} onClick={() => void save()}>Save</Button>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}
