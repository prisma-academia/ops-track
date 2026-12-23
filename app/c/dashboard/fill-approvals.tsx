"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Card } from "@/components/shell";
import { Button } from "@/components/ui/button";

type Fill = { id: string; productType: string; liters: string | number; pricePerLiter: string | number; totalAmount: string | number; createdAt: string; vehicle: { plateNumber: string }; driver: { fullName: string }; station: { name: string } };

/** COM-002: fills waiting at the pump for your approval. Refreshes every 15 seconds. */
export function FillApprovals() {
  const [waiting, setWaiting] = useState<Fill[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await apiGet<{ waiting: Fill[] }>("/api/client/fuel-orders");
    if (res.data) setWaiting(res.data.waiting);
  }, []);
  useEffect(() => {
    const first = setTimeout(load, 0);
    const t = setInterval(load, 15_000);
    return () => { clearTimeout(first); clearInterval(t); };
  }, [load]);
  if (!waiting.length) return null;

  async function decide(id: string, approve: boolean) {
    let note: string | undefined;
    if (!approve) {
      const r = prompt("Why are you declining? The station will see this.");
      if (r === null) return;
      note = r.trim() || undefined;
    }
    setBusy(id);
    const res = await apiPost(`/api/client/fuel-orders/${id}`, { approve, note });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    toast.success(approve ? "Approved: the station can pump now" : "Declined");
    void load();
  }

  return (
    <Card>
      <h2 className="mb-1 text-base font-semibold">Waiting for your approval</h2>
      <p className="mb-3 text-sm text-muted-foreground">A driver is at the pump. Nothing is charged until the station records the fill.</p>
      <ul className="divide-y divide-border">
        {waiting.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm">
            <div>
              <p className="font-medium">{f.vehicle.plateNumber} · {Number(f.liters)} L {f.productType}</p>
              <p className="text-muted-foreground">{f.driver.fullName} at {f.station.name} · ₦{Number(f.totalAmount).toLocaleString()} (₦{Number(f.pricePerLiter).toLocaleString()}/L)</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" disabled={busy === f.id} onClick={() => decide(f.id, true)}>Approve</Button>
              <Button size="sm" variant="outline" disabled={busy === f.id} onClick={() => decide(f.id, false)}>Decline</Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}
