"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

/** FIN-003: credit hold banner and control on a postpaid client's page. */
export function CreditHold({ clientId, holdAt, reason, source, canEdit }: { clientId: string; holdAt: string | null; reason: string | null; source: string | null; canEdit: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function set(hold: boolean) {
    let why: string | undefined;
    if (hold) {
      const r = prompt("Why is this account going on credit hold?");
      if (r === null) return;
      if (!r.trim()) { toast.error("A reason is required."); return; }
      why = r.trim();
    }
    setPending(true);
    const res = await apiPost(`/api/tenant/clients/${clientId}/credit-hold`, { hold, reason: why });
    setPending(false);
    if (res.error) { toast.error(res.error.message); return; }
    router.refresh();
  }
  if (!holdAt) {
    return canEdit ? (
      <div className="flex justify-end"><Button variant="outline" size="sm" disabled={pending} onClick={() => set(true)}>Put credit on hold</Button></div>
    ) : null;
  }
  return (
    <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm">
      <div>
        <p className="font-medium text-destructive">Credit on hold: fuelling on account is blocked</p>
        <p className="text-muted-foreground">{reason}{source === "AUTO" ? " Lifts automatically once nothing is overdue." : ""}</p>
      </div>
      {canEdit ? <Button size="sm" variant="outline" disabled={pending} onClick={() => set(false)}>Release hold</Button> : null}
    </div>
  );
}
