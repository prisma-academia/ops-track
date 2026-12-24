"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPut } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TENANT_MFA_POLICIES, TENANT_MFA_POLICY_LABELS, type TenantMfaPolicy } from "@/lib/auth/tenant-mfa-policy";

type Coverage = { policy: TenantMfaPolicy; staff: number; enrolled: number; mustEnrol: number };

/**
 * Q5: the owner chooses who must use two-step sign-in in the workspace
 * (owners by default). Changing it asks for a fresh code (Q31). People the
 * policy newly covers see the set-up prompt on their next page.
 */
export function MfaPolicyCard() {
  const [data, setData] = useState<Coverage | null>(null);
  const [choice, setChoice] = useState<TenantMfaPolicy | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirm, dialog] = useConfirm();

  useEffect(() => {
    let live = true;
    void apiGet<Coverage>("/api/tenant/mfa/policy").then((res) => {
      if (!live || !res.data) return;
      setData(res.data);
      setChoice(res.data.policy);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!data || !choice) return null;

  async function save() {
    if (!choice) return;
    if (choice === "optional" && !(await confirm({ title: "Make two-step sign-in optional for owners?", description: "Owners could then sign in with a password alone. This is not recommended.", confirmLabel: "Make optional", destructive: true }))) return;
    setPending(true);
    setError(null);
    const res = await apiPut<Coverage>("/api/tenant/mfa/policy", { policy: choice });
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
          {data.enrolled} of {data.staff} active staff have it on{data.mustEnrol ? `; ${data.mustEnrol} still have to set it up (they can look around but not change anything until they do)` : ""}.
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
        <Button disabled={pending || choice === data.policy} onClick={() => void save()}>Save</Button>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}
