"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { Card } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Driver = { id: string; fullName: string };

function LiveCode({ driverId }: { driverId: string }) {
  const [code, setCode] = useState<{ code: string; secondsLeft: number; qr: string } | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const res = await apiGet<{ code: string; secondsLeft: number }>(`/api/client/drivers/${driverId}/code`);
      if (!alive || !res.data) return;
      const qr = await QRCode.toDataURL(res.data.code, { margin: 1, width: 180 });
      setCode({ ...res.data, qr });
      timer = setTimeout(tick, Math.max(1, res.data.secondsLeft) * 1000 + 200);
    };
    timer = setTimeout(tick, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [driverId]);
  if (!code) return <p className="text-sm text-muted-foreground">Loading code…</p>;
  return (
    <div className="flex items-center gap-4" aria-live="polite">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={code.qr} alt={`Pump code ${code.code}`} width={120} height={120} className="rounded bg-white p-1" />
      <div>
        <p className="font-mono text-2xl tracking-widest">{code.code}</p>
        <p className="text-xs text-muted-foreground">Changes in {code.secondsLeft}s · works once</p>
      </div>
    </div>
  );
}

/**
 * COM-002: how each driver proves who they are at the pump. Set a PIN, or
 * show the rotating code on this phone for the attendant to scan or type.
 */
export function DriverPumpAccess({ drivers }: { drivers: Driver[] }) {
  const [pins, setPins] = useState<Record<string, string>>({});
  const [showing, setShowing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!drivers.length) return null;

  async function savePin(id: string) {
    setBusy(id);
    const res = await apiPost(`/api/client/drivers/${id}/pin`, { pin: pins[id] ?? "" });
    setBusy(null);
    if (res.error) { toast.error(res.error.message); return; }
    setPins({ ...pins, [id]: "" });
    toast.success("PIN saved. The driver must give it at the pump from now on.");
  }

  return (
    <Card>
      <h2 className="mb-1 text-base font-semibold">Driver pump access</h2>
      <p className="mb-3 text-sm text-muted-foreground">{"Once a driver has a PIN or a code, the station can't fuel your vehicles for them without it."}</p>
      <ul className="divide-y divide-border">
        {drivers.map((d) => (
          <li key={d.id} className="flex flex-col gap-3 py-3">
            <p className="text-sm font-medium">{d.fullName}</p>
            <div className="flex flex-wrap items-end gap-2">
              <div className="space-y-1">
                <Label htmlFor={`pin-${d.id}`}>New PIN (4–5 digits)</Label>
                <Input id={`pin-${d.id}`} type="password" inputMode="numeric" autoComplete="new-password" maxLength={5} className="w-32" value={pins[d.id] ?? ""} onChange={(e) => setPins({ ...pins, [d.id]: e.target.value.replace(/\D/g, "") })} />
              </div>
              <Button size="sm" variant="outline" disabled={busy === d.id || !/^\d{4,5}$/.test(pins[d.id] ?? "")} onClick={() => savePin(d.id)}>Save PIN</Button>
              <Button size="sm" variant="outline" onClick={() => setShowing(showing === d.id ? null : d.id)}>{showing === d.id ? "Hide code" : "Show pump code"}</Button>
            </div>
            {showing === d.id ? <LiveCode driverId={d.id} /> : null}
          </li>
        ))}
      </ul>
    </Card>
  );
}
