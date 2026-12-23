"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Card } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type Fill = { id: string; status: string; liters: number | string; productType: string; totalAmount: number | string; createdAt: string; vehicle: { plateNumber: string }; driver: { fullName: string }; client: { companyName: string | null } };

/**
 * COM-002: fills at this station waiting for the client's approval, and those
 * approved and ready to pump. Refreshes every 15 seconds.
 */
export function WaitingFills({ stationId }: { stationId: string }) {
  const [fills, setFills] = useState<Fill[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!stationId) return;
    const res = await apiGet<{ orders: Fill[] }>(`/api/tenant/clients/dispense?stationId=${stationId}`);
    if (res.data) setFills(res.data.orders.filter((o) => o.status === "PENDING_APPROVAL" || o.status === "APPROVED"));
  }, [stationId]);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 15_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);

  async function act(id: string, action: "dispense" | "cancel") {
    let reason: string | undefined;
    if (action === "cancel") {
      const r = prompt("Why is this fill cancelled?");
      if (r === null) return;
      if (!r.trim()) { toast.error("A reason is required."); return; }
      reason = r.trim();
    }
    setBusy(id);
    const res = await apiPost(`/api/tenant/clients/dispense/${id}`, { action, reason });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(action === "dispense" ? "Fill recorded" : "Fill cancelled");
    void load();
  }

  if (!fills.length) return null;
  return (
    <Card>
      <h2 className="mb-3 text-sm font-semibold">Waiting fills</h2>
      <ul className="divide-y divide-border text-sm">
        {fills.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div>
              <p className="font-medium">{f.vehicle.plateNumber} · {Number(f.liters)} L {f.productType}</p>
              <p className="text-xs text-muted-foreground">{f.client.companyName ?? "Client"} · {f.driver.fullName} · ₦{Number(f.totalAmount).toLocaleString()}</p>
            </div>
            <div className="flex items-center gap-2">
              {f.status === "APPROVED" ? <Badge>Approved: pump now</Badge> : <Badge variant="outline">Waiting for client</Badge>}
              {f.status === "APPROVED" ? <Button size="sm" disabled={busy === f.id} onClick={() => act(f.id, "dispense")}>Record fill</Button> : null}
              <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => act(f.id, "cancel")}>Cancel</Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
