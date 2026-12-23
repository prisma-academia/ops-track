"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Switch } from "@/components/ui/switch";

/**
 * COM-005 (`07` W5): let station devices fuel this prepaid client while
 * offline, up to a signed per-vehicle allowance that expires after a few
 * hours. Anything over the allowance becomes an exception when it syncs.
 */
export function OfflineAllowanceSwitch({ clientId, enabled, canEdit }: { clientId: string; enabled: boolean; canEdit: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();

  async function toggle(next: boolean) {
    if (next) {
      const ok = await confirm({
        title: "Allow offline fuelling for this client?",
        description: "Station devices will keep a short-lived allowance per vehicle (capped by the prepaid balance, the tank and the daily limits) and may fuel without a connection. Fills are checked when the device syncs; anything over the allowance opens an exception.",
        confirmLabel: "Allow offline",
      });
      if (!ok) return;
    }
    setBusy(true);
    const res = await apiPatch(`/api/tenant/clients/${clientId}`, { offlineAllowance: next });
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success(next ? "Offline fuelling allowed" : "Offline fuelling switched off. Allowances already on devices run out within hours.");
    router.refresh();
  }

  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3 text-sm">
      {confirmDialog}
      <div>
        <p className="font-medium">Offline fuelling</p>
        <p className="text-xs text-muted-foreground">
          {enabled ? "Allowed: station devices may fuel this client offline, within a signed allowance per vehicle." : "Off: every fill on this account needs a connection."}
        </p>
      </div>
      <Switch checked={enabled} disabled={!canEdit || busy} onCheckedChange={(v) => void toggle(v)} aria-label="Allow offline fuelling" />
    </section>
  );
}
