"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Card } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Fill = {
  id: string; status: string; liters: number | string; productType: string; totalAmount: number | string; createdAt: string;
  decidedAt?: string | null; dispensedAt?: string | null; voidReason?: string | null;
  vehicle: { plateNumber: string }; driver: { fullName: string }; client: { companyName: string | null };
};

/** Same window as the server (lib/commercial/fuel-authorisation.ts). */
const APPROVAL_TTL_MS = 60 * 60_000;
const isExpired = (f: Fill, now: number) =>
  (f.status === "PENDING_APPROVAL" || f.status === "APPROVED") && now - new Date(f.decidedAt ?? f.createdAt).getTime() > APPROVAL_TTL_MS;
const sameDay = (iso: string, now: number) => new Date(iso).toDateString() === new Date(now).toDateString();

/**
 * COM-002: fills at this station waiting for the client's approval, those
 * approved and ready to pump, and today's dispensed fills (a supervisor can
 * void one with a reason: the money goes back and the client is told).
 * Refreshes every 15 seconds.
 */
export function WaitingFills({ stationId, canVoid = false }: { stationId: string; canVoid?: boolean }) {
  const [orders, setOrders] = useState<Fill[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [busy, setBusy] = useState<string | null>(null);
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

  async function act(id: string, action: "dispense" | "cancel" | "void") {
    let reason: string | undefined;
    if (action !== "dispense") {
      const r = prompt(action === "void" ? "Why is this fill voided? The client sees the reason and the money goes back to their account." : "Why is this fill cancelled?");
      if (r === null) return;
      if (!r.trim()) { toast.error("A reason is required."); return; }
      reason = r.trim();
    }
    setBusy(id);
    const res = await apiPost(`/api/tenant/clients/dispense/${id}`, { action, reason });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(action === "dispense" ? "Fill recorded" : action === "void" ? "Fill voided and the money reversed" : "Fill cancelled");
    void load();
  }

  const waiting = orders.filter((o) => o.status === "PENDING_APPROVAL" || o.status === "APPROVED");
  const today = orders.filter((o) => (o.status === "DISPENSED" || o.status === "VOIDED") && sameDay(o.dispensedAt ?? o.createdAt, now));
  if (!waiting.length && !today.length) return null;

  return (
    <div className="space-y-4">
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
                    <p className="text-xs text-muted-foreground">{f.client.companyName ?? "Client"} · {f.driver.fullName} · ₦{Number(f.totalAmount).toLocaleString()}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {expired ? <Badge variant="secondary">Expired: send a new request</Badge> : f.status === "APPROVED" ? <Badge>Approved: pump now</Badge> : <Badge variant="outline">Waiting for client</Badge>}
                    {f.status === "APPROVED" && !expired ? <Button size="sm" disabled={busy === f.id} onClick={() => act(f.id, "dispense")}>Record fill</Button> : null}
                    <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => act(f.id, "cancel")}>Cancel</Button>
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
            {canVoid ? "Void a fill recorded by mistake: the amount goes back to the client's account and they are told why." : "Ask a supervisor to void a fill recorded by mistake."}
          </p>
          <ul className="divide-y divide-border text-sm">
            {today.map((f) => (
              <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <div>
                  <p className={f.status === "VOIDED" ? "font-medium line-through text-muted-foreground" : "font-medium"}>
                    {f.vehicle.plateNumber} · {Number(f.liters)} L {f.productType} · ₦{Number(f.totalAmount).toLocaleString()}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {f.client.companyName ?? "Client"} · {f.driver.fullName} · {new Date(f.dispensedAt ?? f.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    {f.status === "VOIDED" && f.voidReason ? ` · Voided: ${f.voidReason}` : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {f.status === "VOIDED" ? <Badge variant="secondary">Voided</Badge> : null}
                  {f.status === "DISPENSED" && canVoid ? (
                    <Button size="sm" variant="outline" className="text-destructive" disabled={busy === f.id} onClick={() => act(f.id, "void")}>Void</Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
    </div>
  );
}
