"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleAlert, CircleCheck, Truck } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { useConfirm } from "@/components/ds/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * INV-003 (US-5.6): send product to another station, receive what arrives,
 * and see the variance of each transfer. Litres leave the source tank's book
 * when sent and join the destination tank's book when received.
 */

type Tank = { id: string; name: string; product: string; capacity: number; bookLitres: number };
type StationOpt = { id: string; name: string; tanks: Tank[] };
type Transfer = {
  id: string;
  status: "IN_TRANSIT" | "RECEIVED" | "CANCELLED";
  product: string;
  from: { stationId: string; station: string; tankId: string; tank: string };
  to: { stationId: string; station: string; tankId: string | null; tank: string | null };
  litresSent: number;
  litresReceived: number | null;
  varianceLitres: number | null;
  tolerancePct: number | null;
  withinTolerance: boolean | null;
  reference: string | null;
  note: string | null;
  receiveNote: string | null;
  cancelReason: string | null;
  ticketId: string | null;
  sentAt: string;
  sentBy: string | null;
  receivedAt: string | null;
  receivedBy: string | null;
  sentByMe: boolean;
};
type Data = { transfers: Transfer[]; stations: StationOpt[] };

const L = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`;
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

function StatusCell({ t }: { t: Transfer }) {
  if (t.status === "CANCELLED") return <span className="text-muted-foreground">Cancelled{t.cancelReason ? ` · ${t.cancelReason}` : ""}</span>;
  if (t.status === "IN_TRANSIT") return <span className="inline-flex items-center gap-1"><Truck className="size-4 text-amber-500" aria-hidden />In transit</span>;
  const v = t.varianceLitres ?? 0;
  return t.withinTolerance ? (
    <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Received{v ? ` (${v > 0 ? "+" : ""}${L(v)})` : ""}</span>
  ) : (
    <span className="inline-flex items-center gap-1"><CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />{v < 0 ? "Short" : "Over"} {L(Math.abs(v))} (beyond {t.tolerancePct}%)</span>
  );
}

export function TransfersBoard({ canOperate, isOwner }: { canOperate: boolean; isOwner: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [send, setSend] = useState({ fromStationId: "", fromTankId: "", toStationId: "", toTankId: "", litres: "", reference: "" });
  const [receiving, setReceiving] = useState<{ id: string; toTankId: string; litres: string; note: string } | null>(null);
  const [cancelling, setCancelling] = useState<{ id: string; reason: string } | null>(null);
  const [confirm, confirmDialog] = useConfirm();

  const load = useCallback(async () => {
    const res = await apiGet<Data>("/api/tenant/stock-transfers");
    if (res.error) setMessage({ ok: false, text: res.error.message });
    else if (res.data) setData(res.data);
  }, []);

  useEffect(() => {
    let live = true;
    void apiGet<Data>("/api/tenant/stock-transfers").then((res) => {
      if (!live) return;
      if (res.error) setMessage({ ok: false, text: res.error.message });
      else if (res.data) setData(res.data);
    });
    return () => {
      live = false;
    };
  }, []);

  const stations = useMemo(() => data?.stations ?? [], [data]);
  const fromStation = stations.find((s) => s.id === send.fromStationId);
  const fromTank = fromStation?.tanks.find((t) => t.id === send.fromTankId);
  const toStation = stations.find((s) => s.id === send.toStationId);
  const toTanks = (toStation?.tanks ?? []).filter((t) => !fromTank || t.product === fromTank.product);
  const tanksOf = (stationId: string, product: string) => (stations.find((s) => s.id === stationId)?.tanks ?? []).filter((t) => t.product === product);

  async function submitSend(e: React.FormEvent) {
    e.preventDefault();
    if (!fromTank || !toStation) return;
    const ok = await confirm({
      title: `Send ${L(Number(send.litres))} of ${fromTank.product}?`,
      description: `From ${fromStation?.name} (${fromTank.name}) to ${toStation.name}. ${fromTank.name}'s book level goes down now; ${toStation.name} receives it when it arrives.`,
      confirmLabel: "Send",
    });
    if (!ok) return;
    setBusy(true);
    setMessage(null);
    const res = await apiPost("/api/tenant/stock-transfers", { fromTankId: send.fromTankId, toStationId: send.toStationId, toTankId: send.toTankId || null, litres: Number(send.litres), reference: send.reference || null });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setMessage({ ok: true, text: "Transfer sent. It shows as in transit until the receiving station records it." });
    setSend((s) => ({ ...s, litres: "", reference: "" }));
    await load();
  }

  async function submitReceive(t: Transfer) {
    if (!receiving) return;
    setBusy(true);
    setMessage(null);
    const res = await apiPost<{ transfer: { withinTolerance: boolean; varianceLitres: number } }>(`/api/tenant/stock-transfers/${t.id}`, { action: "receive", toTankId: receiving.toTankId || null, litresReceived: Number(receiving.litres), note: receiving.note || null });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    const r = res.data!.transfer;
    setMessage({ ok: r.withinTolerance, text: r.withinTolerance ? "Received." : `Received with a variance of ${L(r.varianceLitres)}; an exception was raised for follow-up.` });
    setReceiving(null);
    await load();
  }

  async function cancel(t: Transfer) {
    const ok = await confirm({ title: "Cancel this transfer?", description: `${L(t.litresSent)} goes back into ${t.from.tank} at ${t.from.station}. Only cancel if the product never left.`, confirmLabel: "Cancel transfer", destructive: true });
    if (!ok || !cancelling?.reason.trim()) return;
    setBusy(true);
    const res = await apiPost(`/api/tenant/stock-transfers/${t.id}`, { action: "cancel", reason: cancelling.reason.trim() });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    setCancelling(null);
    setMessage({ ok: true, text: "Transfer cancelled; the litres are back in the source tank's book." });
    await load();
  }

  if (!data) return message ? <p className="text-sm text-destructive">{message.text}</p> : null;
  const inTransit = data.transfers.filter((t) => t.status === "IN_TRANSIT");

  return (
    <div className="flex flex-col gap-6">
      {confirmDialog}
      {canOperate ? (
        <Card>
          <CardHeader>
            <CardTitle>Send to another station</CardTitle>
            <CardDescription>Record product leaving one of your stations for another, so it doesn&apos;t look like a loss here or a gain there.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={submitSend} className="flex flex-wrap items-end gap-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="xfer-from-station" className="text-xs">From station</Label>
                <Select value={send.fromStationId} onValueChange={(v) => setSend((s) => ({ ...s, fromStationId: v, fromTankId: "", toTankId: "" }))}>
                  <SelectTrigger id="xfer-from-station" className="w-48"><SelectValue placeholder="Choose station" /></SelectTrigger>
                  <SelectContent>{stations.map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="xfer-from-tank" className="text-xs">From tank</Label>
                <Select value={send.fromTankId} onValueChange={(v) => setSend((s) => ({ ...s, fromTankId: v, toTankId: "" }))} disabled={!fromStation}>
                  <SelectTrigger id="xfer-from-tank" className="w-56"><SelectValue placeholder="Choose tank" /></SelectTrigger>
                  <SelectContent>{(fromStation?.tanks ?? []).map((t) => <SelectItem key={t.id} value={t.id}>{t.name} · {t.product} · {L(t.bookLitres)}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="xfer-to-station" className="text-xs">To station</Label>
                <Select value={send.toStationId} onValueChange={(v) => setSend((s) => ({ ...s, toStationId: v, toTankId: "" }))}>
                  <SelectTrigger id="xfer-to-station" className="w-48"><SelectValue placeholder="Choose station" /></SelectTrigger>
                  <SelectContent>{stations.filter((s) => s.id !== send.fromStationId).map((s) => <SelectItem key={s.id} value={s.id}>{s.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="xfer-to-tank" className="text-xs">Into tank (optional)</Label>
                <Select value={send.toTankId} onValueChange={(v) => setSend((s) => ({ ...s, toTankId: v }))} disabled={!toStation || !fromTank}>
                  <SelectTrigger id="xfer-to-tank" className="w-48"><SelectValue placeholder="Decide on receipt" /></SelectTrigger>
                  <SelectContent>{toTanks.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="xfer-litres" className="text-xs">Litres sent</Label>
                <Input id="xfer-litres" className="w-32" inputMode="decimal" required value={send.litres} onChange={(e) => setSend((s) => ({ ...s, litres: e.target.value }))} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="xfer-ref" className="text-xs">Truck / note no.</Label>
                <Input id="xfer-ref" className="w-36" value={send.reference} onChange={(e) => setSend((s) => ({ ...s, reference: e.target.value }))} />
              </div>
              <Button type="submit" size="sm" disabled={busy || !fromTank || !toStation || !(Number(send.litres) > 0)}>Send</Button>
            </form>
          </CardContent>
        </Card>
      ) : null}

      {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}

      <Card>
        <CardHeader>
          <CardTitle>Transfers</CardTitle>
          <CardDescription>{inTransit.length ? `${inTransit.length} in transit.` : "Nothing in transit."} Shortage beyond the product&apos;s transit-loss tolerance raises an exception at the receiving station.</CardDescription>
        </CardHeader>
        <CardContent>
          {data.transfers.length ? (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="p-2 font-medium">Sent</th>
                    <th className="p-2 font-medium">From → to</th>
                    <th className="p-2 text-right font-medium">Sent</th>
                    <th className="p-2 text-right font-medium">Received</th>
                    <th className="p-2 font-medium">Status</th>
                    <th className="p-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {data.transfers.map((t) => (
                    <tr key={t.id} className={t.status === "CANCELLED" ? "text-muted-foreground" : undefined}>
                      <td className="p-2 whitespace-nowrap">
                        {when(t.sentAt)}
                        <span className="block text-xs text-muted-foreground">by {t.sentBy}{t.reference ? ` · ${t.reference}` : ""}</span>
                      </td>
                      <td className="p-2">
                        {t.from.station} ({t.from.tank}) → {t.to.station}{t.to.tank ? ` (${t.to.tank})` : ""}
                        <span className="block text-xs text-muted-foreground">{t.product}{t.receiveNote ? ` · “${t.receiveNote}”` : ""}</span>
                      </td>
                      <td className="p-2 text-right font-mono">{L(t.litresSent)}</td>
                      <td className="p-2 text-right font-mono">{t.litresReceived == null ? "—" : L(t.litresReceived)}</td>
                      <td className="p-2"><StatusCell t={t} /></td>
                      <td className="p-2">
                        {t.status === "IN_TRANSIT" && canOperate ? (
                          receiving?.id === t.id ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Select value={receiving.toTankId} onValueChange={(v) => setReceiving((r) => (r ? { ...r, toTankId: v } : r))}>
                                <SelectTrigger aria-label="Into tank" className="h-8 w-40"><SelectValue placeholder="Into tank" /></SelectTrigger>
                                <SelectContent>{tanksOf(t.to.stationId, t.product).map((k) => <SelectItem key={k.id} value={k.id}>{k.name}</SelectItem>)}</SelectContent>
                              </Select>
                              <Input aria-label="Litres received" placeholder="Litres received" className="h-8 w-32" inputMode="decimal" autoFocus value={receiving.litres} onChange={(e) => setReceiving((r) => (r ? { ...r, litres: e.target.value } : r))} />
                              <Input aria-label="Note" placeholder="Note (needed if short)" className="h-8 w-48" value={receiving.note} onChange={(e) => setReceiving((r) => (r ? { ...r, note: e.target.value } : r))} />
                              <Button size="sm" disabled={busy || receiving.litres === "" || !receiving.toTankId} onClick={() => void submitReceive(t)}>Save</Button>
                              <Button size="sm" variant="ghost" onClick={() => setReceiving(null)}>Cancel</Button>
                            </div>
                          ) : cancelling?.id === t.id ? (
                            <div className="flex flex-wrap items-center gap-2">
                              <Input aria-label="Why is the transfer cancelled?" placeholder="Why cancel?" className="h-8 w-48" autoFocus value={cancelling.reason} onChange={(e) => setCancelling((c) => (c ? { ...c, reason: e.target.value } : c))} />
                              <Button size="sm" variant="destructive" disabled={busy || !cancelling.reason.trim()} onClick={() => void cancel(t)}>Cancel transfer</Button>
                              <Button size="sm" variant="ghost" onClick={() => setCancelling(null)}>Keep</Button>
                            </div>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              <Button size="sm" variant="outline" onClick={() => setReceiving({ id: t.id, toTankId: t.to.tankId ?? "", litres: String(t.litresSent), note: "" })}>Receive…</Button>
                              {t.sentByMe || isOwner ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => setCancelling({ id: t.id, reason: "" })}>Cancel…</Button> : null}
                            </div>
                          )
                        ) : t.ticketId ? (
                          <a href={`/admin/station/tickets/${t.ticketId}`} className="text-xs underline-offset-2 hover:underline">Exception</a>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No transfers yet.</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
