"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPut } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * Q4 / Q13 (owner decisions 2026-12-24): what is kept after a person is
 * erased or a workspace is deleted, and whether hard delete runs here.
 */
type Policy = { keepBuyerIdentityOnRetainedInvoices: boolean; note?: string; updatedAt: string | null; hardDeleteEnabled: boolean };

export function RetentionPolicyCard({ canWrite }: { canWrite: boolean }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  useEffect(() => {
    let alive = true;
    void apiGet<Policy>("/api/platform/dsr/retention-policy").then((r) => {
      if (alive && r.data) setPolicy(r.data);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function save(keep: boolean) {
    if (keep && note.trim().length < 10) return void toast.error("Say why the tax rules need it (at least 10 characters).");
    const ok = await confirm({
      title: keep ? "Keep the buyer's name and TIN on kept invoices?" : "Stop keeping the buyer's name and TIN?",
      description: keep
        ? "Workspaces deleted from now on keep their business name and TIN on the invoices kept for tax. Do this only if counsel confirms the tax rules require it."
        : "Workspaces deleted from now on show 'Deleted workspace' and no TIN on kept invoices. Invoices already kept do not change.",
      confirmLabel: keep ? "Keep name and TIN" : "Anonymise buyer",
      destructive: !keep,
    });
    if (!ok) return;
    setBusy(true);
    const r = await apiPut<Policy>("/api/platform/dsr/retention-policy", { keepBuyerIdentityOnRetainedInvoices: keep, ...(note.trim() ? { note: note.trim() } : {}) });
    setBusy(false);
    // step_up_required opens the authenticator prompt; save again after.
    if (r.error) return void (r.error.code !== "step_up_required" && toast.error(r.error.message));
    if (r.data) setPolicy(r.data);
    setNote("");
    toast.success("Retention policy saved.");
  }

  if (!policy) return null;
  return (
    <Card>
      {confirmDialog}
      <CardHeader>
        <CardTitle>What is kept</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          Permanent deletion on this server:{" "}
          <Badge variant={policy.hardDeleteEnabled ? "destructive" : "outline"}>{policy.hardDeleteEnabled ? "on" : "off"}</Badge>{" "}
          <span className="text-muted-foreground">Switch it on in <a href="/settings/compliance" className="text-primary underline-offset-2 hover:underline">Settings → Compliance</a> only once counsel has confirmed the retention rules (6 years for invoices) and a backup restore drill has passed; both dates are asked for.</span>
        </p>
        <p className="text-muted-foreground">
          Always kept: invoices, payments, ledger journals and the audit log. Audit rows keep the id of the workspace they came from after it is deleted, and the log shows its name marked &quot;(deleted)&quot;. Erasing a person blanks their names, e-mails and phones (record ids and financial links stay) and deletes their stored KYC documents and photos.
        </p>
        <p>
          Buyer on invoices kept after deletion:{" "}
          <span className="font-medium">{policy.keepBuyerIdentityOnRetainedInvoices ? "business name and TIN kept" : "anonymised (\u201cDeleted workspace\u201d, no TIN)"}</span>
          {policy.note ? <span className="text-muted-foreground"> ({policy.note})</span> : null}
        </p>
        {canWrite && (
          <div className="flex flex-wrap items-end gap-2">
            {!policy.keepBuyerIdentityOnRetainedInvoices && (
              <div className="space-y-1">
                <Label htmlFor="retention-note">Why the tax rules need it</Label>
                <Input id="retention-note" className="w-80" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Counsel's advice and date" />
              </div>
            )}
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void save(!policy.keepBuyerIdentityOnRetainedInvoices)}>
              {policy.keepBuyerIdentityOnRetainedInvoices ? "Anonymise the buyer again" : "Keep name and TIN"}
            </Button>
            <span className="text-xs text-muted-foreground">Owners only, with a fresh two-step code.</span>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
