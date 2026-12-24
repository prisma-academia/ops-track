"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * CON-003 (follow-up): the two billing actions support uses most, straight
 * from the 360 view: extend the trial or paid period (goodwill, outage,
 * grace) and apply a coupon. Same routes, rules and four-eyes thresholds as
 * the Billing console; the reason is audited.
 */
export function TenantBillingActions({ tenantId, hasSubscription }: { tenantId: string; hasSubscription: boolean }) {
  const router = useRouter();
  const [confirm, confirmDialog] = useConfirm();
  const [days, setDays] = useState("7");
  const [code, setCode] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<"extend" | "coupon" | null>(null);

  const reasonOk = () => {
    if (reason.trim().length >= 5) return true;
    toast.error("Give a reason (at least 5 characters). It is audited.");
    return false;
  };

  async function extend() {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > 366) return void toast.error("Days: a whole number from 1 to 366.");
    if (!reasonOk()) return;
    const ok = await confirm({ title: `Extend by ${n} day${n === 1 ? "" : "s"}?`, description: "Moves the trial end or the current period end. The workspace is not charged for the extra days.", confirmLabel: "Extend" });
    if (!ok) return;
    setBusy("extend");
    const r = await apiPost(`/api/platform/billing/tenants/${tenantId}/extend`, { days: n, reason: reason.trim() });
    setBusy(null);
    if (r.error) return void toast.error(r.error.message);
    toast.success("Extended.");
    setReason("");
    router.refresh();
  }

  async function grant() {
    if (code.trim().length < 3) return void toast.error("Enter the coupon code.");
    if (!reasonOk()) return;
    setBusy("coupon");
    const r = await apiPost<{ outcome: string }>(`/api/platform/billing/tenants/${tenantId}/coupon`, { code: code.trim(), reason: reason.trim() });
    setBusy(null);
    if (r.error) return void toast.error(r.error.message);
    toast.success(r.data?.outcome === "approval_requested" ? "Sent for approval: a second staff member has to approve this coupon." : "Coupon applied. It discounts the next plan invoice.");
    setCode("");
    setReason("");
    router.refresh();
  }

  return (
    <div className="space-y-3 border-t pt-3">
      {confirmDialog}
      <p className="text-xs font-medium text-muted-foreground">Billing actions</p>
      <div className="grid gap-1">
        <Label htmlFor={`bill-reason-${tenantId}`}>Reason (audited)</Label>
        <Input id={`bill-reason-${tenantId}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Outage on 12 Dec, two days goodwill" />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {hasSubscription ? (
          <div className="grid gap-1">
            <Label htmlFor={`bill-days-${tenantId}`}>Extend (days)</Label>
            <div className="flex gap-2">
              <Input id={`bill-days-${tenantId}`} className="w-20" inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} />
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={extend}>
                {busy === "extend" ? "Extending…" : "Extend"}
              </Button>
            </div>
          </div>
        ) : null}
        <div className="grid gap-1">
          <Label htmlFor={`bill-coupon-${tenantId}`}>Coupon code</Label>
          <div className="flex gap-2">
            <Input id={`bill-coupon-${tenantId}`} className="w-36" maxLength={32} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} />
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={grant}>
              {busy === "coupon" ? "Applying…" : "Apply coupon"}
            </Button>
          </div>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Large coupons (50% or more, NGN 50,000 or more, or forever) go to Approvals first. Credit, gifts and trials stay on the Billing page.</p>
    </div>
  );
}
