"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost, newIdempotencyKey } from "@/lib/client/api";

type Stage = "AT_DEPOT" | "LOADED" | "DEPARTED" | "ARRIVED";
type Card = {
  company: string;
  reference: string | null;
  status: string;
  product: string;
  litres: number;
  truck: string | null;
  driver: string | null;
  from: string | null;
  to: string;
  stages: { stage: Stage; at: string | null }[];
  drops: { id: string; to: string; litres: number }[];
  pods: { receiverName: string; litres: number | null; at: string; deliveryId: string | null }[];
};
type Queued = { id: string; kind: "check-ins" | "pod" | "incidents"; label: string; body: Record<string, unknown>; error?: string };

/** FLT-011 follow-up: problems the driver can report from the link. */
const PROBLEMS = [
  ["BREAKDOWN", "Breakdown"],
  ["ACCIDENT", "Accident"],
  ["ROBBERY", "Robbery or theft"],
  ["DIVERSION", "Stopped or diverted"],
  ["SPILL", "Spill or leak"],
  ["OTHER", "Other problem"],
] as const;

const STAGE_LABEL: Record<Stage, string> = { AT_DEPOT: "I am at the depot", LOADED: "Loaded", DEPARTED: "Departed", ARRIVED: "Arrived" };
const DONE_LABEL: Record<Stage, string> = { AT_DEPOT: "At the depot", LOADED: "Loaded", DEPARTED: "Departed", ARRIVED: "Arrived" };
const when = (s: string) => new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const ref = () => newIdempotencyKey().replace(/[^A-Za-z0-9_-]/g, "");

/** Best-effort location: a few seconds, then go on without it. */
function locate(): Promise<{ latitude: number; longitude: number; accuracyM: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ latitude: Number(p.coords.latitude.toFixed(6)), longitude: Number(p.coords.longitude.toFixed(6)), accuracyM: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60_000 },
    );
  });
}

/** Signature pad on a canvas (finger or mouse). */
function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const drawn = useRef(false);
  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height };
  };
  const start = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    drawing.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y } = point(e);
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.strokeStyle = "#111827";
    ctx.beginPath();
    ctx.moveTo(x, y);
  };
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = e.currentTarget.getContext("2d");
    if (!ctx) return;
    const { x, y } = point(e);
    ctx.lineTo(x, y);
    ctx.stroke();
    drawn.current = true;
  };
  const end = () => {
    if (!drawing.current) return;
    drawing.current = false;
    if (drawn.current && canvas.current) onChange(canvas.current.toDataURL("image/png"));
  };
  const clear = () => {
    const c = canvas.current;
    c?.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    drawn.current = false;
    onChange(null);
  };
  return (
    <div className="grid gap-1">
      <canvas
        ref={canvas}
        width={600}
        height={200}
        aria-label="Receiver's signature"
        className="h-32 w-full touch-none rounded-md border bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
      />
      <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={clear}>Clear signature</Button>
    </div>
  );
}

/**
 * FLT-011: the driver's trip page. Big buttons, one screen, works offline:
 * every tap goes into a queue on the phone and is sent when there is signal
 * (each with its own reference, so a resend records once).
 */
export function DriverTripApp({ token, initial }: { token: string; initial: Card }) {
  const base = `/api/tenant/driver-trip/${encodeURIComponent(token)}`;
  const storeKey = `opstrack-driver-queue:${token.slice(-24)}`;
  const [card, setCard] = useState<Card>(initial);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState<{ ticket: string; seals: string } | null>(null);
  const [pod, setPod] = useState<{ deliveryId: string; receiverName: string; receiverPhone: string; litres: string; note: string; signature: string | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ type: string; location: string; description: string } | null>(null);
  const flushing = useRef(false);
  /** The queue itself; state only mirrors it for the screen. Loaded from the phone on first use. */
  const queueRef = useRef<Queued[] | null>(null);

  const current = useCallback((): Queued[] => {
    if (queueRef.current === null) {
      try {
        queueRef.current = JSON.parse(localStorage.getItem(storeKey) ?? "[]") as Queued[];
      } catch {
        queueRef.current = [];
      }
    }
    return queueRef.current;
  }, [storeKey]);

  const save = useCallback((q: Queued[]) => {
    queueRef.current = q;
    setQueue(q);
    try {
      localStorage.setItem(storeKey, JSON.stringify(q));
    } catch {
      /* private mode or full: the queue lives while the page is open */
    }
  }, [storeKey]);

  const refresh = useCallback(async () => {
    const res = await apiGet<{ trip: Card }>(base);
    if (res.data?.trip) setCard(res.data.trip);
  }, [base]);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    let sent = 0;
    try {
      save(current());
      // Items added while sending go out in the same run.
      const tried = new Set<string>();
      let next: Queued | undefined;
      while ((next = current().find((x) => !x.error && !tried.has(x.id)))) {
        const item = next;
        tried.add(item.id);
        const res = await apiPost(`${base}/${item.kind}`, item.body, { idempotencyKey: false });
        const st = res.error?.status;
        if (!res.error) {
          save(current().filter((x) => x.id !== item.id));
          sent++;
        } else if (st === undefined || st >= 500 || st === 429 || st === 408) {
          break; // no signal or server busy: try again later, in order
        } else {
          save(current().map((x) => (x.id === item.id ? { ...x, error: res.error!.message } : x)));
        }
      }
    } finally {
      flushing.current = false;
    }
    if (sent) {
      setNotice(`${sent} update${sent === 1 ? "" : "s"} sent to dispatch.`);
      await refresh();
    }
  }, [base, current, refresh, save]);

  useEffect(() => {
    // flush() loads the queue saved on the phone (taps from an earlier visit) and sends it.
    const on = () => {
      setOnline(true);
      void flush();
    };
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const timer = window.setInterval(() => void flush(), 30_000);
    void flush();
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.clearInterval(timer);
    };
  }, [flush]);

  const enqueue = async (item: Omit<Queued, "id">) => {
    save([...current(), { ...item, id: ref() }]);
    setNotice(navigator.onLine ? "Sending…" : "Saved on the phone. It will be sent when you have signal.");
    await flush();
  };

  const checkIn = async (stage: Stage, extra: Record<string, unknown> = {}) => {
    setBusy(stage);
    const where = await locate();
    await enqueue({ kind: "check-ins", label: DONE_LABEL[stage], body: { stage, at: new Date().toISOString(), clientRef: ref(), ...(where ?? {}), ...extra } });
    // Show it at once, even before it reaches dispatch.
    setCard((c) => ({ ...c, stages: c.stages.map((s) => (s.stage === stage && !s.at ? { ...s, at: new Date().toISOString() } : s)) }));
    setBusy(null);
  };

  const submitPod = async () => {
    if (!pod) return;
    setBusy("POD");
    const where = await locate();
    await enqueue({
      kind: "pod",
      label: `Delivery to ${pod.receiverName}`,
      body: {
        clientRef: ref(),
        at: new Date().toISOString(),
        deliveryId: pod.deliveryId || null,
        receiverName: pod.receiverName,
        receiverPhone: pod.receiverPhone || null,
        litresReceived: pod.litres ? Number(pod.litres) : null,
        signature: pod.signature,
        note: pod.note || null,
        ...(where ? { latitude: where.latitude, longitude: where.longitude } : {}),
      },
    });
    setPod(null);
    setBusy(null);
  };

  const submitProblem = async () => {
    if (!problem) return;
    setBusy("PROBLEM");
    const where = await locate();
    await enqueue({
      kind: "incidents",
      label: PROBLEMS.find(([v]) => v === problem.type)?.[1] ?? "Problem",
      body: { clientRef: ref(), at: new Date().toISOString(), type: problem.type, location: problem.location || null, description: problem.description, ...(where ? { latitude: where.latitude, longitude: where.longitude } : {}) },
    });
    setProblem(null);
    setBusy(null);
  };

  const closed = card.status !== "IN_TRANSIT";
  const pending = queue.filter((q) => !q.error);
  const failed = queue.filter((q) => q.error);

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4">
      <header className="space-y-1">
        <p className="text-sm text-muted-foreground">{card.company}{card.reference ? ` · ${card.reference}` : ""}</p>
        <h1 className="text-2xl font-semibold">{card.product} {card.litres.toLocaleString("en-NG")} L</h1>
        <p>{card.from ?? "Depot"} → {card.to}</p>
        <p className="text-sm text-muted-foreground">{card.truck ?? "Truck"}{card.driver ? ` · ${card.driver}` : ""}</p>
      </header>

      <div role="status" aria-live="polite" className="text-sm">
        {!online && <p className="rounded-md bg-muted p-2">No signal. Your taps are saved on the phone and sent later.</p>}
        {pending.length > 0 && <p className="rounded-md bg-muted p-2">{pending.length} waiting to send: {pending.map((q) => q.label).join(", ")}</p>}
        {notice && <p className="p-1 text-muted-foreground">{notice}</p>}
        {failed.map((f) => (
          <p key={f.id} className="rounded-md border border-destructive p-2">{f.label}: {f.error}</p>
        ))}
      </div>

      {closed ? (
        <p className="rounded-md border p-3">This trip is closed. Thank you.</p>
      ) : (
        <section aria-label="Check in" className="grid gap-3">
          {card.stages.map((s) => (
            <Button
              key={s.stage}
              size="lg"
              className="h-14 justify-between text-base"
              variant={s.at ? "outline" : "default"}
              disabled={busy !== null || !!s.at}
              onClick={() => (s.stage === "LOADED" ? setLoading({ ticket: "", seals: "" }) : checkIn(s.stage))}
            >
              <span>{s.at ? `${DONE_LABEL[s.stage]} ✓` : STAGE_LABEL[s.stage]}</span>
              <span className="text-sm font-normal">{s.at ? when(s.at) : busy === s.stage ? "Getting location…" : ""}</span>
            </Button>
          ))}
        </section>
      )}

      {loading && (
        <section aria-label="Loading details" className="grid gap-3 rounded-md border p-3">
          <div className="grid gap-1">
            <Label htmlFor="dt-ticket">Loading ticket number</Label>
            <Input id="dt-ticket" value={loading.ticket} onChange={(e) => setLoading({ ...loading, ticket: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-seals">Seal numbers (comma between them)</Label>
            <Input id="dt-seals" value={loading.seals} onChange={(e) => setLoading({ ...loading, seals: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button
              className="flex-1"
              onClick={async () => {
                const seals = loading.seals.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
                setLoading(null);
                await checkIn("LOADED", { loadingTicket: loading.ticket.trim() || null, seals });
              }}
            >
              Send loaded
            </Button>
            <Button variant="outline" onClick={() => setLoading(null)}>Cancel</Button>
          </div>
        </section>
      )}

      {card.status !== "CANCELLED" && !pod && (
        <Button size="lg" variant="secondary" className="h-14 text-base" onClick={() => setPod({ deliveryId: card.drops.length === 1 ? card.drops[0].id : "", receiverName: "", receiverPhone: "", litres: "", note: "", signature: null })}>
          Proof of delivery
        </Button>
      )}

      {pod && (
        <section aria-label="Proof of delivery" className="grid gap-3 rounded-md border p-3">
          {card.drops.length > 1 && (
            <div className="grid gap-1">
              <Label htmlFor="dt-drop">Which drop</Label>
              <select id="dt-drop" className="h-10 rounded-md border bg-background px-2" value={pod.deliveryId} onChange={(e) => setPod({ ...pod, deliveryId: e.target.value })}>
                <option value="">Not sure</option>
                {card.drops.map((d) => <option key={d.id} value={d.id}>{d.to} · {d.litres.toLocaleString("en-NG")} L</option>)}
              </select>
            </div>
          )}
          <div className="grid gap-1">
            <Label htmlFor="dt-rname">Receiver&apos;s name</Label>
            <Input id="dt-rname" autoComplete="name" value={pod.receiverName} onChange={(e) => setPod({ ...pod, receiverName: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-rphone">Receiver&apos;s phone (gets a WhatsApp copy)</Label>
            <Input id="dt-rphone" type="tel" inputMode="tel" value={pod.receiverPhone} onChange={(e) => setPod({ ...pod, receiverPhone: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-litres">Litres received</Label>
            <Input id="dt-litres" inputMode="decimal" value={pod.litres} onChange={(e) => setPod({ ...pod, litres: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label>Receiver signs here</Label>
            <SignaturePad onChange={(signature) => setPod((p) => (p ? { ...p, signature } : p))} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-note">Note</Label>
            <Textarea id="dt-note" value={pod.note} onChange={(e) => setPod({ ...pod, note: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy !== null || pod.receiverName.trim().length < 2} onClick={submitPod}>Send proof of delivery</Button>
            <Button variant="outline" onClick={() => setPod(null)}>Cancel</Button>
          </div>
        </section>
      )}

      {!closed && !problem && (
        <Button size="lg" variant="outline" className="h-12 text-base" onClick={() => setProblem({ type: "BREAKDOWN", location: "", description: "" })}>
          Report a problem
        </Button>
      )}

      {problem && (
        <section aria-label="Report a problem" className="grid gap-3 rounded-md border p-3">
          <div className="grid gap-1">
            <Label htmlFor="dt-ptype">What happened</Label>
            <select id="dt-ptype" className="h-10 rounded-md border bg-background px-2" value={problem.type} onChange={(e) => setProblem({ ...problem, type: e.target.value })}>
              {PROBLEMS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-pwhere">Where (road, town)</Label>
            <Input id="dt-pwhere" value={problem.location} onChange={(e) => setProblem({ ...problem, location: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-pdesc">Tell dispatch what happened</Label>
            <Textarea id="dt-pdesc" value={problem.description} onChange={(e) => setProblem({ ...problem, description: e.target.value })} />
          </div>
          <p className="text-xs text-muted-foreground">Your location is sent with it. If anyone is hurt or in danger, call for help first.</p>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy !== null || problem.description.trim().length < 5} onClick={submitProblem}>Send to dispatch</Button>
            <Button variant="outline" onClick={() => setProblem(null)}>Cancel</Button>
          </div>
        </section>
      )}

      {card.pods.length > 0 && (
        <section aria-label="Delivered" className="text-sm">
          <h2 className="font-medium">Delivered</h2>
          <ul className="text-muted-foreground">
            {card.pods.map((p, i) => <li key={i}>{p.receiverName}{p.litres !== null ? ` · ${p.litres.toLocaleString("en-NG")} L` : ""} · {when(p.at)}</li>)}
          </ul>
        </section>
      )}
    </main>
  );
}
