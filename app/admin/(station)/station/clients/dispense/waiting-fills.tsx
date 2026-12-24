"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Card } from "@/components/shell";
import { ReasonDialog } from "@/components/ds";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Fill = {
  id: string; status: string; liters: number | string; productType: string; totalAmount: number | string; createdAt: string;
  decidedAt?: string | null; dispensedAt?: string | null; voidReason?: string | null;
  /** Q8: a void above the policy amount waiting for a second person. */
  voidRequestedById?: string | null; voidRequestReason?: string | null; voidRequestedAt?: string | null;
  vehicle: { plateNumber: string }; driver: { fullName: string }; client: { companyName: string | null };
};

type Action = "dispense" | "cancel" | "void" | "decline_void";

/** Same window as the server (lib/commercial/fuel-authorisation.ts). */
const APPROVAL_TTL_MS = 60 * 60_000;
const isExpired = (f: Fill, now: number) =>
  (f.status === "PENDING_APPROVAL" || f.status === "APPROVED") && now - new Date(f.decidedAt ?? f.createdAt).getTime() > APPROVAL_TTL_MS;
const sameDay = (iso: string, now: number) => new Date(iso).toDateString() === new Date(now).toDateString();
const naira = (v: number | string) => `₦${Number(v).toLocaleString()}`;

const REASON_COPY: Record<Exclude<Action, "dispense">, { title: string; description: string; confirmLabel: string }> = {
  void: {
    title: "Void this fill?",
    description: "The client sees the reason and the money goes back to their account. Above your business's void limit it goes to a second person first.",
    confirmLabel: "Void fill",
  },
  cancel: { title: "Cancel this fill?", description: "Say why it is cancelled.", confirmLabel: "Cancel fill" },
  decline_void: { title: "Decline this void?", description: "The fill stays recorded. The person who asked sees your reason.", confirmLabel: "Decline void" },
};

/**
 * COM-002: fills at this station waiting for the client's approval, those
 * approved and ready to pump, and today's dispensed fills (a supervisor can
 * void one with a reason: the money goes back and the client is told).
 * Q8: a non-owner's void above the policy amount waits here for a second
 * person (approve or decline); the requester can withdraw it. Only the owner
 * can void once the station day is submitted. Refreshes every 15 seconds.
 */
export function WaitingFills({ stationId, canVoid = false, userId = null }: { stationId: string; canVoid?: boolean; userId?: string | null }) {
  const [orders, setOrders] = useState<Fill[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ id: string; action: Exclude<Action, "dispense"> } | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const load = useCallback(async () => {
    if (!stationId) return;
    const res = await apiGet<{ orders: Fill[] }>(`/api/tenant/clients/dispense?stationId=${stationId}`);
    if (res.data) setOrders(res.data.orders);
    setNow(Date.now());
  }, [stationId]);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 15_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  async function send(id: string, action: Action, reason?: string): Promise<boolean> {
    setBusy(id);
    const res = await apiPost<{ status: string }>(`/api/tenant/clients/dispense/${id}`, { action, reason });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return false; }
    const status = res.data?.status;
    toast.success(
      action === "dispense" ? "Fill recorded"
        : status === "VOID_REQUESTED" ? "Void sent to a second person for approval. Nothing moves until they approve."
          : action === "void" ? "Fill voided and the money reversed"
            : action === "decline_void" ? "Void request closed; the fill stays recorded"
              : "Fill cancelled",
    );
    void load();
    return true;
  }

  async function approveVoid(f: Fill) {
    const ok = await confirm({
      title: `Approve voiding ${naira(f.totalAmount)}?`,
      description: `Reason given: ${f.voidRequestReason ?? "none"}. The money goes back to ${f.client.companyName ?? "the client"} and they are told. This can't be undone.`,
      confirmLabel: "Approve void",
      destructive: true,
    });
    if (ok) await send(f.id, "void", f.voidRequestReason ?? undefined);
  }

  async function withdrawVoid(f: Fill) {
    const ok = await confirm({ title: "Withdraw your void request?", description: "The fill stays recorded as it is.", confirmLabel: "Withdraw request" });
    if (ok) await send(f.id, "decline_void");
  }

  const waiting = orders.filter((o) => o.status === "PENDING_APPROVAL" || o.status === "APPROVED");
  const today = orders.filter((o) => (o.status === "DISPENSED" || o.status === "VOIDED") && (sameDay(o.dispensedAt ?? o.createdAt, now) || (o.status === "DISPENSED" && !!o.voidRequestedById)));
  if (!waiting.length && !today.length) return null;
  const copy = asking ? REASON_COPY[asking.action] : null;

  return (
    <div className="space-y-4">
      {confirmDialog}
      {asking && copy ? (
        <ReasonDialog
          open
          onOpenChange={(open) => { if (!open) setAsking(null); }}
          title={copy.title}
          description={copy.description}
          confirmLabel={copy.confirmLabel}
          onConfirm={async (reason) => {
            const ok = await send(asking.id, asking.action, reason);
            if (ok) setAsking(null);
            return ok;
          }}
        />
      ) : null}

      {waiting.length ? (
        <Card>
          <h2 className="mb-3 text-sm font-semibold">Waiting fills</h2>
          <ul className="divide-y divide-border text-sm">
            {waiting.map((f) => {
              const expired = isExpired(f, now);
              return (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div>
                    <p className="font-medium">{f.vehicle.plateNumber} · {Number(f.liters)} L {f.productType}</p>
                    <p className="text-xs text-muted-foreground">{f.client.companyName ?? "Client"} · {f.driver.fullName} · {naira(f.totalAmount)}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {expired ? <Badge variant="secondary">Expired: send a new request</Badge> : f.status === "APPROVED" ? <Badge>Approved: pump now</Badge> : <Badge variant="outline">Waiting for client</Badge>}
                    {f.status === "APPROVED" && !expired ? <Button size="sm" disabled={busy === f.id} onClick={() => void send(f.id, "dispense")}>Record fill</Button> : null}
                    <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => setAsking({ id: f.id, action: "cancel" })}>Cancel</Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}

      {today.length ? (
        <Card>
          <h2 className="mb-1 text-sm font-semibold">Today&apos;s client fills</h2>
          <p className="mb-3 text-xs text-muted-foreground">
            {canVoid
              ? "Void a fill recorded by mistake: the amount goes back to the client's account and they are told why. Large voids need a second person; once the station day is submitted only the owner can void."
              : "Ask a supervisor to void a fill recorded by mistake."}
          </p>
          <ul className="divide-y divide-border text-sm">
            {today.map((f) => {
              const requested = f.status === "DISPENSED" && !!f.voidRequestedById;
              const mine = requested && !!userId && f.voidRequestedById === userId;
              return (
                <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <div>
                    <p className={f.status === "VOIDED" ? "font-medium line-through text-muted-foreground" : "font-medium"}>
                      {f.vehicle.plateNumber} · {Number(f.liters)} L {f.productType} · {naira(f.totalAmount)}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {f.client.companyName ?? "Client"} · {f.driver.fullName} · {new Date(f.dispensedAt ?? f.createdAt).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                      {f.status === "VOIDED" && f.voidReason ? ` · Voided: ${f.voidReason}` : ""}
                      {requested ? ` · Void asked: ${f.voidRequestReason ?? ""}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {f.status === "VOIDED" ? <Badge variant="secondary">Voided</Badge> : null}
                    {requested ? <Badge variant="outline">{mine ? "Waiting for a second person" : "Void to approve"}</Badge> : null}
                    {requested && canVoid && !mine ? (
                      <>
                        <Button size="sm" variant="outline" className="text-destructive" disabled={busy === f.id} onClick={() => void approveVoid(f)}>Approve void</Button>
                        <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => setAsking({ id: f.id, action: "decline_void" })}>Decline</Button>
                      </>
                    ) : null}
                    {requested && mine ? (
                      <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => void withdrawVoid(f)}>Withdraw</Button>
                    ) : null}
                    {f.status === "DISPENSED" && !requested && canVoid ? (
                      <Button size="sm" variant="outline" className="text-destructive" disabled={busy === f.id} onClick={() => setAsking({ id: f.id, action: "void" })}>Void</Button>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
