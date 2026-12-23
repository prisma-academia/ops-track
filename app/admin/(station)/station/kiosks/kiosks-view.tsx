"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiDelete, apiGet, apiPost, apiPut } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

/**
 * ID-004 (US-2.3): manage station kiosks. Enrol a shared phone (the kiosk key
 * is shown once, to be entered in the station app), give staff a PIN on it,
 * see who is signed in, take PINs away and retire a lost phone.
 */

type Kiosk = {
  id: string;
  name: string | null;
  platform: string;
  appVersion: string | null;
  kioskStationId: string;
  stationName: string | null;
  currentUserId: string | null;
  currentUserName: string | null;
  lastSeenAt: string;
  hasPush: boolean;
  _count: { kioskPins: number };
};

type Person = { userId: string; name: string; isOwner: boolean; hasPin: boolean; lockedUntil: string | null; lastUsedAt: string | null; pinSetAt: string | null };
type Detail = { id: string; name: string | null; stationId: string; currentUserId: string | null; people: Person[] };

function ago(iso: string | null): string {
  if (!iso) return "never";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h ago` : new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

function newInstallId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return "web-" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function KiosksView({ stations, canWrite }: { stations: Array<{ id: string; name: string }>; canWrite: boolean }) {
  const [kiosks, setKiosks] = useState<Kiosk[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    void apiGet<{ kiosks: Kiosk[] }>("/api/tenant/kiosks").then((res) => {
      if (!live) return;
      if (res.data) {
        setKiosks(res.data.kiosks);
        setError(null);
      } else setError(res.error?.message ?? "Couldn't load the kiosks.");
    });
    return () => {
      live = false;
    };
  }, [tick]);

  return (
    <div className="space-y-6">
      {canWrite ? <EnrolCard stations={stations} onEnrolled={load} /> : null}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Kiosks</CardTitle>
          <CardDescription>
            Staff pick their name on the kiosk and enter their PIN. Switching ends the previous person&apos;s session; a kiosk left alone for 15 minutes signs its
            person out, and push notifications go to whoever is signed in.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!kiosks ? (
            <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>
          ) : kiosks.length === 0 ? (
            <p className="text-sm text-muted-foreground">No kiosks yet.{canWrite ? " Enrol a shared station phone above." : ""}</p>
          ) : (
            <ul className="divide-y divide-border">
              {kiosks.map((k) => (
                <li key={k.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                        <span className="truncate">{k.name ?? "Kiosk"}</span>
                        <Badge variant="outline">{k.stationName ?? "Station"}</Badge>
                        {k.currentUserName ? <Badge>On now: {k.currentUserName}</Badge> : <Badge variant="secondary">Locked</Badge>}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {k._count.kioskPins} {k._count.kioskPins === 1 ? "person has" : "people have"} a PIN · last used {ago(k.lastSeenAt)}
                        {k.appVersion ? ` · app ${k.appVersion}` : ""}
                        {k.hasPush ? "" : " · no push token yet"}
                      </p>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => setOpen(open === k.id ? null : k.id)}>
                      {open === k.id ? "Close" : "PINs"}
                    </Button>
                  </div>
                  {open === k.id ? <KioskPins kiosk={k} canWrite={canWrite} onChanged={load} /> : null}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function EnrolCard({ stations, onEnrolled }: { stations: Array<{ id: string; name: string }>; onEnrolled: () => void }) {
  const [stationId, setStationId] = useState<string>(stations[0]?.id ?? "");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState<string | null>(null);

  async function enrol() {
    if (!stationId) return;
    setBusy(true);
    const res = await apiPost<{ kioskId: string; kioskKey: string }>("/api/tenant/kiosks", {
      stationId,
      device: { installId: newInstallId(), name: name.trim() || undefined, platform: "OTHER" },
    });
    setBusy(false);
    if (res.error || !res.data) {
      toast.error(res.error?.message ?? "Couldn't enrol the kiosk.");
      return;
    }
    setKey(res.data.kioskKey);
    setName("");
    onEnrolled();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Enrol a kiosk</CardTitle>
        <CardDescription>Turn a shared station phone into a kiosk. You get a kiosk key once: enter it in the station app on that phone.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="kiosk-station">Station</Label>
          <Select value={stationId} onValueChange={setStationId}>
            <SelectTrigger id="kiosk-station" className="w-56">
              <SelectValue placeholder="Choose a station" />
            </SelectTrigger>
            <SelectContent>
              {stations.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor="kiosk-name">Name (optional)</Label>
          <Input id="kiosk-name" className="w-56" maxLength={100} placeholder="Forecourt phone" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Button disabled={!stationId || busy} onClick={() => void enrol()}>
          {busy ? "Enrolling…" : "Enrol kiosk"}
        </Button>
      </CardContent>
      <Dialog open={key !== null} onOpenChange={(o) => !o && setKey(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Kiosk key</DialogTitle>
            <DialogDescription>Enter this key in the station app on the kiosk phone. It is shown only now; if you lose it, retire the kiosk and enrol it again.</DialogDescription>
          </DialogHeader>
          <code className="block break-all rounded-md border bg-muted px-3 py-2 font-mono text-sm select-all">{key}</code>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                if (key) void navigator.clipboard?.writeText(key).then(() => toast.success("Copied."));
              }}
            >
              Copy
            </Button>
            <Button onClick={() => setKey(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

function KioskPins({ kiosk, canWrite, onChanged }: { kiosk: Kiosk; canWrite: boolean; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pinFor, setPinFor] = useState<Person | null>(null);
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: "remove"; person: Person } | { kind: "retire" } | null>(null);

  const [tick, setTick] = useState(0);
  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let live = true;
    void apiGet<Detail>(`/api/tenant/kiosks/${kiosk.id}`).then((res) => {
      if (!live) return;
      if (res.data) setDetail(res.data);
      else setError(res.error?.message ?? "Couldn't load the PINs.");
    });
    return () => {
      live = false;
    };
  }, [kiosk.id, tick]);

  async function savePin() {
    if (!pinFor) return;
    setBusy(true);
    const res = await apiPut<{ set: boolean }>(`/api/tenant/kiosks/${kiosk.id}/pins`, { userId: pinFor.userId, pin });
    setBusy(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    toast.success(`PIN set for ${pinFor.name}.`);
    setPinFor(null);
    setPin("");
    load();
    onChanged();
  }

  async function runConfirm() {
    if (!confirm) return;
    const c = confirm;
    setConfirm(null);
    setBusy(true);
    const res =
      c.kind === "remove"
        ? await apiDelete<{ removed: boolean }>(`/api/tenant/kiosks/${kiosk.id}/pins?userId=${encodeURIComponent(c.person.userId)}`)
        : await apiDelete<{ retired: boolean }>(`/api/tenant/kiosks/${kiosk.id}`);
    setBusy(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    toast.success(c.kind === "remove" ? `PIN removed for ${c.person.name}.` : "Kiosk retired. Its key no longer works.");
    if (c.kind === "remove") load();
    onChanged();
  }

  return (
    <div className="mt-3 rounded-md border p-3">
      {!detail ? (
        <p className="text-sm text-muted-foreground">{error ?? "Loading…"}</p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {detail.people.map((p) => (
              <li key={p.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 text-sm">
                    <span>{p.name}</span>
                    {p.isOwner ? <Badge variant="outline">Owner</Badge> : null}
                    {detail.currentUserId === p.userId ? <Badge>On now</Badge> : null}
                    {p.lockedUntil ? <Badge variant="destructive">Locked out until {new Date(p.lockedUntil).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}</Badge> : null}
                  </p>
                  <p className="text-xs text-muted-foreground">{p.hasPin ? `PIN set · last used ${ago(p.lastUsedAt)}` : "No PIN on this kiosk"}</p>
                </div>
                {canWrite ? (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" disabled={busy} onClick={() => { setPin(""); setPinFor(p); }}>
                      {p.hasPin ? (p.lockedUntil ? "Reset PIN" : "Change PIN") : "Set PIN"}
                    </Button>
                    {p.hasPin ? (
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "remove", person: p })}>
                        Remove
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </li>
            ))}
            {detail.people.length === 0 ? <li className="py-2 text-sm text-muted-foreground">Nobody is assigned to this station yet.</li> : null}
          </ul>
          {canWrite ? (
            <div className="mt-3 flex justify-end">
              <Button variant="destructive" size="sm" disabled={busy} onClick={() => setConfirm({ kind: "retire" })}>
                Retire kiosk
              </Button>
            </div>
          ) : null}
        </>
      )}
      <Dialog open={pinFor !== null} onOpenChange={(o) => !o && setPinFor(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>PIN for {pinFor?.name}</DialogTitle>
            <DialogDescription>4 to 6 digits, used only on this kiosk. Avoid repeated digits and sequences like 1234. Setting a PIN also clears a lock-out.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="kiosk-pin">PIN</Label>
            <Input id="kiosk-pin" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setPinFor(null)}>
              Cancel
            </Button>
            <Button disabled={busy || pin.length < 4} onClick={() => void savePin()}>
              {busy ? "Saving…" : "Save PIN"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <AlertDialog open={confirm !== null} onOpenChange={(o) => !o && setConfirm(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirm?.kind === "retire" ? "Retire this kiosk?" : `Remove ${confirm?.kind === "remove" ? confirm.person.name : ""}'s PIN?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {confirm?.kind === "retire"
                ? "Use this for a lost or replaced phone. Its kiosk key stops working, everyone on it is signed out and its PINs are no longer usable."
                : "They can no longer sign in on this kiosk. If they are on it now, they are signed out."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={() => void runConfirm()}>{confirm?.kind === "retire" ? "Retire" : "Remove"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
