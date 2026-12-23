"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { useFormat } from "@/components/format-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export type OfferRow = {
  id: string;
  status: string;
  destination: string;
  depot: string | null;
  product: string | null;
  litersRequested: number;
  ratePerLiter: number | null;
  message: string | null;
  offeredAt: string;
  expiresAt: string | null;
  respondedAt: string | null;
  declineReason: string | null;
  tripId: string | null;
  truck: { id: string; label: string } | null;
  driver: { id: string; label: string } | null;
};
export type Option = { id: string; label: string; disabled?: boolean; note?: string };

const STATUS_LABEL: Record<string, string> = { ACCEPTED: "Accepted", REJECTED: "Declined", EXPIRED: "Expired", CANCELLED: "Withdrawn", PENDING: "Waiting" };

/** FLT-012: answer trip offers. Accepting names the truck and driver; the server runs the dispatch checks. */
export function OffersBoard({ pending, answered, trucks, drivers, canAnswer }: { pending: OfferRow[]; answered: OfferRow[]; trucks: Option[]; drivers: Option[]; canAnswer: boolean }) {
  const router = useRouter();
  const f = useFormat();
  const [confirm, confirmDialog] = useConfirm();
  const [choice, setChoice] = useState<Record<string, { truckId: string; driverId: string; reason: string }>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const pick = (o: OfferRow) => choice[o.id] ?? { truckId: o.truck?.id ?? "", driverId: o.driver?.id ?? "", reason: "" };
  const set = (o: OfferRow, patch: Partial<{ truckId: string; driverId: string; reason: string }>) => setChoice((c) => ({ ...c, [o.id]: { ...pick(o), ...patch } }));

  async function accept(o: OfferRow) {
    const c = pick(o);
    if (!c.truckId || !c.driverId) return void toast.error("Choose the truck and the driver first.");
    const truck = trucks.find((t) => t.id === c.truckId)?.label ?? "the truck";
    const ok = await confirm({ title: `Accept ${f.litres(o.litersRequested)} to ${o.destination}?`, description: `The trip is created with ${truck}. The dispatch team is told at once.`, confirmLabel: "Accept offer" });
    if (!ok) return;
    setBusy(o.id);
    const res = await apiPost<{ tripId: string }>(`/api/partner/offers/${o.id}/accept`, { truckId: c.truckId, driverId: c.driverId });
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Offer accepted. The trip is on its way to dispatch.");
    router.refresh();
  }

  async function decline(o: OfferRow) {
    const c = pick(o);
    const ok = await confirm({ title: `Decline ${f.litres(o.litersRequested)} to ${o.destination}?`, description: "The dispatch team can offer it to another transporter.", confirmLabel: "Decline offer", destructive: true });
    if (!ok) return;
    setBusy(o.id);
    const res = await apiPost(`/api/partner/offers/${o.id}/decline`, { reason: c.reason || null });
    setBusy(null);
    if (res.error) return void toast.error(res.error.message);
    toast.success("Offer declined.");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      {confirmDialog}
      <section className="flex flex-col gap-3">
        <h2 className="text-sm font-semibold">Waiting for your answer</h2>
        {pending.length === 0 ? <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No offers right now. New offers are e-mailed to you as they come in.</p> : null}
        {pending.map((o) => {
          const c = pick(o);
          return (
            <article key={o.id} className="rounded-xl border border-border bg-card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{f.litres(o.litersRequested)}{o.product ? ` ${o.product}` : ""} to {o.destination}</p>
                  <p className="text-xs text-muted-foreground">
                    {o.depot ? `From ${o.depot} · ` : ""}
                    {o.ratePerLiter != null ? `${f.money(o.ratePerLiter)} per litre · ` : "Rate to be agreed · "}
                    Offered {f.dateTime(o.offeredAt)}
                    {o.expiresAt ? ` · Answer by ${f.dateTime(o.expiresAt)}` : ""}
                  </p>
                  {o.message ? <p className="mt-2 text-sm">{o.message}</p> : null}
                </div>
                {o.ratePerLiter != null ? <p className="text-sm tabular-nums">About {f.money(o.ratePerLiter * o.litersRequested)}</p> : null}
              </div>
              {canAnswer ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
                  <div className="grid gap-1">
                    <Label htmlFor={`truck-${o.id}`}>Truck</Label>
                    <select id={`truck-${o.id}`} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={c.truckId} onChange={(e) => set(o, { truckId: e.target.value })}>
                      <option value="">Choose a truck</option>
                      {trucks.map((t) => <option key={t.id} value={t.id} disabled={t.disabled}>{t.label}{t.note ? ` (${t.note})` : ""}</option>)}
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor={`driver-${o.id}`}>Driver</Label>
                    <select id={`driver-${o.id}`} className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={c.driverId} onChange={(e) => set(o, { driverId: e.target.value })}>
                      <option value="">Choose a driver</option>
                      {drivers.map((d) => <option key={d.id} value={d.id} disabled={d.disabled}>{d.label}{d.note ? ` (${d.note})` : ""}</option>)}
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <Label htmlFor={`reason-${o.id}`}>Reason if you decline (optional)</Label>
                    <Textarea id={`reason-${o.id}`} rows={1} maxLength={1000} value={c.reason} onChange={(e) => set(o, { reason: e.target.value })} />
                  </div>
                  <div className="flex gap-2">
                    <Button disabled={busy === o.id} onClick={() => void accept(o)}>Accept</Button>
                    <Button variant="outline" disabled={busy === o.id} onClick={() => void decline(o)}>Decline</Button>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-xs text-muted-foreground">Your role can see offers but not answer them.</p>
              )}
            </article>
          );
        })}
      </section>

      <section className="rounded-xl border border-border bg-card">
        <header className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Answered in the last 30 days</h2></header>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground"><tr><th className="px-4 py-2">Offer</th><th className="px-4 py-2">Offered</th><th className="px-4 py-2">Answer</th></tr></thead>
            <tbody className="divide-y divide-border">
              {answered.length === 0 ? <tr><td colSpan={3} className="px-4 py-6 text-center text-muted-foreground">Nothing yet.</td></tr> : null}
              {answered.map((o) => (
                <tr key={o.id}>
                  <td className="px-4 py-2">{f.litres(o.litersRequested)} to {o.destination}{o.truck ? <span className="text-muted-foreground"> · {o.truck.label}</span> : null}</td>
                  <td className="px-4 py-2">{f.date(o.offeredAt)}</td>
                  <td className="px-4 py-2">
                    <Badge variant="outline">{STATUS_LABEL[o.status] ?? o.status}</Badge>
                    {o.declineReason ? <span className="ml-2 text-xs text-muted-foreground">{o.declineReason}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
