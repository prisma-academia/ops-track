"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ReasonDialog, useConfirm } from "@/components/ds";

type Doc = { id: string; type: string; number: string | null; url: string; uploadedAt: string };
const DOC_LABEL: Record<string, string> = { CAC_CERTIFICATE: "CAC certificate", TIN: "Tax ID (TIN)", DIRECTOR_ID: "Director's ID", OTHER: "Other" };
const STAGE: Record<string, { label: string; note: string }> = {
  APPLIED: { label: "Applying", note: "The client is still adding KYC documents. You'll be able to review once they submit." },
  UNDER_REVIEW: { label: "Awaiting your review", note: "Check the documents, then approve with terms or decline." },
  DECLINED: { label: "Declined", note: "The client can't fuel. Reopen to let them apply again." },
  CLOSED: { label: "Closed", note: "This account is closed." },
};

/** COM-001: review a client's application on their page. Shown until the account is active. */
type Action = "approve" | "decline" | "reopen" | "close" | "suspend" | "reactivate";
const DONE: Record<Action, string> = { approve: "Account approved", decline: "Application declined", reopen: "Application reopened", close: "Account closed", suspend: "Account suspended", reactivate: "Account reactivated" };
const ASK: Partial<Record<Action, { title: string; description: string; confirmLabel: string }>> = {
  decline: { title: "Decline this application?", description: "Say why. The client sees the reason and gets an e-mail.", confirmLabel: "Decline" },
  close: { title: "Close this account?", description: "Only an account with no balance owed and no deposit left can be closed. The client gets an e-mail with the reason.", confirmLabel: "Close account" },
  suspend: { title: "Suspend this account?", description: "The client and its team can't sign in, and its drivers can't fuel, until you reactivate it. The client gets an e-mail with the reason.", confirmLabel: "Suspend" },
};

export function AccountReview({ clientId, stage, status = "ACTIVE", reason, docs, canEdit }: { clientId: string; stage: string; status?: string; reason: string | null; docs: Doc[]; canEdit: boolean }) {
  const router = useRouter();
  const [model, setModel] = useState<"PREPAID" | "POSTPAID">("PREPAID");
  const [limit, setLimit] = useState("");
  const [cycle, setCycle] = useState("30");
  const [pending, setPending] = useState<string | null>(null);
  const [asking, setAsking] = useState<Action | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  async function send(action: Action, why?: string): Promise<boolean> {
    setPending(action);
    const res = await apiPost(`/api/tenant/clients/${clientId}/account`, {
      action,
      reason: why,
      ...(action === "approve" ? { terms: { billingModel: model, ...(model === "POSTPAID" ? { creditLimit: Number(limit), billingCycleDays: Number(cycle) } : {}) } } : {}),
    });
    setPending(null);
    if (res.error) { toast.error(res.error.message); return false; }
    toast.success(DONE[action]);
    router.refresh();
    return true;
  }

  async function act(action: Action) {
    if (ASK[action]) { setAsking(action); return; }
    if (action === "reactivate" && !(await confirm({ title: "Reactivate this account?", description: "The client and its team can sign in again and its drivers can fuel. The client gets an e-mail.", confirmLabel: "Reactivate" }))) return;
    await send(action);
  }

  const ask = asking ? ASK[asking] : null;
  const dialogs = (
    <>
      {confirmDialog}
      {ask && asking ? (
        <ReasonDialog open onOpenChange={(o) => (!o ? setAsking(null) : undefined)} title={ask.title} description={ask.description} confirmLabel={ask.confirmLabel} onConfirm={(why) => send(asking, why)} />
      ) : null}
    </>
  );

  // COM-001: an approved account can be suspended (and reactivated) or closed.
  if (stage === "ACTIVE") {
    if (!canEdit && status === "ACTIVE") return null;
    const suspended = status !== "ACTIVE";
    return (
      <section aria-labelledby="acct-status-h" className={`flex flex-wrap items-center gap-3 rounded-xl border p-4 ${suspended ? "border-destructive/40 bg-destructive/5" : "border-border"}`}>
        <h2 id="acct-status-h" className="font-medium">Account</h2>
        <Badge variant={suspended ? "destructive" : "outline"}>{suspended ? "Suspended" : "Active"}</Badge>
        {suspended && reason ? <span className="text-sm text-muted-foreground">Reason: {reason}</span> : null}
        {canEdit ? (
          <div className="ml-auto flex flex-wrap gap-2">
            {suspended ? (
              <Button size="sm" disabled={!!pending} onClick={() => act("reactivate")}>{pending === "reactivate" ? "Reactivating…" : "Reactivate"}</Button>
            ) : (
              <Button size="sm" variant="outline" disabled={!!pending} onClick={() => act("suspend")}>Suspend</Button>
            )}
            <Button size="sm" variant="outline" disabled={!!pending} onClick={() => act("close")}>Close account</Button>
          </div>
        ) : null}
        {dialogs}
      </section>
    );
  }
  const s = STAGE[stage] ?? { label: stage, note: "" };

  return (
    <section aria-labelledby="acct-h" className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="acct-h" className="font-medium">Account application</h2>
        <Badge variant="outline">{s.label}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">{s.note}{reason ? ` Reason: ${reason}` : ""}</p>
      {docs.length ? (
        <ul className="flex flex-col gap-1 text-sm">
          {docs.map((d) => (
            <li key={d.id}>
              <a href={d.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">{DOC_LABEL[d.type] ?? d.type}</a>
              {d.number ? <span className="text-muted-foreground"> · {d.number}</span> : null}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-muted-foreground">No documents yet.</p>}
      {canEdit && stage === "UNDER_REVIEW" ? (
        <div className="flex flex-col gap-3 border-t border-border pt-3">
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-1 text-xs text-muted-foreground">Terms</legend>
            {(["PREPAID", "POSTPAID"] as const).map((m) => (
              <label key={m} className="flex items-center gap-2"><input type="radio" name="model" checked={model === m} onChange={() => setModel(m)} />{m === "PREPAID" ? "Prepaid (wallet)" : "Postpaid (credit)"}</label>
            ))}
          </fieldset>
          {model === "POSTPAID" ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><Label htmlFor="acct-limit">Credit limit (₦)</Label><Input id="acct-limit" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} /></div>
              <div className="space-y-1.5"><Label htmlFor="acct-cycle">Billing cycle (days)</Label><Input id="acct-cycle" inputMode="numeric" value={cycle} onChange={(e) => setCycle(e.target.value)} /></div>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={!!pending || (model === "POSTPAID" && !(Number(limit) > 0))} onClick={() => act("approve")}>{pending === "approve" ? "Approving…" : "Approve account"}</Button>
            <Button size="sm" variant="outline" disabled={!!pending} onClick={() => act("decline")}>Decline</Button>
          </div>
        </div>
      ) : null}
      {canEdit && (stage === "DECLINED" || stage === "CLOSED") ? (
        <div><Button size="sm" variant="outline" disabled={!!pending} onClick={() => act("reopen")}>Reopen application</Button></div>
      ) : null}
      {dialogs}
    </section>
  );
}
