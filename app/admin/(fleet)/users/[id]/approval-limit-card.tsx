"use client";

import { useState } from "react";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ScopedApprovalLimits } from "./scoped-approval-limits";

/** ID-002: how much this user may approve on their own. */
export function ApprovalLimitCard({ userId, initial }: { userId: string; initial: number | null }) {
  const [value, setValue] = useState(initial != null ? String(initial) : "");
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    const approvalLimit = value.trim() === "" ? null : Number(value);
    const res = await apiPatch<{ approvalLimit: number | null }>(`/api/tenant/users/${userId}/approval-limit`, { approvalLimit });
    setBusy(false);
    if (res.error || !res.data) return setMessage({ ok: false, text: res.error?.message ?? "Couldn't save." });
    setSaved(res.data.approvalLimit);
    setMessage({ ok: true, text: "Saved." });
  }

  return (
    <Card className="border-border/40 shadow-sm">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Approval limit</CardTitle>
        <CardDescription className="text-xs">
          The largest expense or payment this user can approve. Leave empty for no personal limit (amounts at or above the owner threshold in policies always need you).
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={save} className="flex flex-wrap items-end gap-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="approval-limit">Up to (₦)</Label>
            <Input id="approval-limit" type="number" min={0} step="1000" inputMode="numeric" className="w-44" value={value} onChange={(e) => setValue(e.target.value)} placeholder="No limit" />
          </div>
          <Button type="submit" variant="outline" disabled={busy || (value.trim() === "" ? saved === null : Number(value) === saved)}>Save</Button>
          {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}
        </form>
        <ScopedApprovalLimits userId={userId} />
      </CardContent>
    </Card>
  );
}
