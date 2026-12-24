"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiGet, apiPost, newIdempotencyKey } from "@/lib/client/api";
import { DRIVER_LANGS, DRIVER_TEXT, fill, type DriverLang, type DriverText } from "./driver-trip-i18n";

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
  /** FLT-010 follow-up: the driver's cash on this trip. */
  cash?: { advanced: number; spent: number; balance: number; settled: boolean; mine: { category: string; amount: number; at: string; receipt: boolean; voided: boolean }[] };
};
type Purpose = "LOADING_TICKET" | "SEAL" | "POD" | "RECEIPT" | "OTHER";
/** A photo waiting to go with a queued item: uploaded first, then its reference goes in the body. */
type PendingPhoto = { purpose: Purpose; label: string; field: "photos" | "receiptRef"; dataUrl?: string; url?: string };
type Queued = { id: string; kind: "check-ins" | "pod" | "incidents" | "expenses"; label: string; body: Record<string, unknown>; photos?: PendingPhoto[]; error?: string };

const PROBLEMS = ["BREAKDOWN", "ACCIDENT", "ROBBERY", "DIVERSION", "SPILL", "OTHER"] as const;
const CATEGORIES = ["DIESEL", "TOLLS", "FEEDING", "UNION_LEVY", "POLICE", "REPAIRS", "PARKING", "OTHER"] as const;
const MAX_PHOTOS_PER_ITEM = 3;
const LANG_KEY = "opstrack-driver-lang";

const when = (s: string) => new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });
const naira = (n: number) => `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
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

/**
 * Shrink a phone photo to a JPEG of at most 1280 px (a few hundred KB), so it
 * fits the phone's offline queue and goes up on a weak signal.
 */
function shrinkPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("read"));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("decode"));
      img.onload = () => {
        const scale = Math.min(1, 1280 / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("canvas"));
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", 0.7));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/** Take photos with the phone camera (or pick from the gallery). */
function PhotoPicker({ t, label, photos, onChange, max = MAX_PHOTOS_PER_ITEM }: { t: DriverText; label: string; photos: string[]; onChange: (p: string[]) => void; max?: number }) {
  const input = useRef<HTMLInputElement>(null);
  const [failed, setFailed] = useState(false);
  return (
    <div className="grid gap-1">
      <Label>{label}</Label>
      <div className="flex flex-wrap items-center gap-2">
        {photos.map((p, i) => (
          <div key={i} className="flex items-center gap-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={p} alt={`${t.photoAdded} ${i + 1}`} className="h-14 w-14 rounded border object-cover" />
            <Button type="button" variant="ghost" size="sm" onClick={() => onChange(photos.filter((_, j) => j !== i))}>{t.removePhoto}</Button>
          </div>
        ))}
        {photos.length < max && (
          <Button type="button" variant="outline" onClick={() => input.current?.click()}>{t.takePhoto}</Button>
        )}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";
          if (!file) return;
          try {
            setFailed(false);
            onChange([...photos, await shrinkPhoto(file)].slice(0, max));
          } catch {
            setFailed(true);
          }
        }}
      />
      {failed && <p className="text-sm text-destructive">{t.photoFailed}</p>}
    </div>
  );
}

/** Signature pad on a canvas (finger or mouse). */
function SignaturePad({ t, onChange }: { t: DriverText; onChange: (dataUrl: string | null) => void }) {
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
        aria-label={t.signatureLabel}
        className="h-32 w-full touch-none rounded-md border bg-white"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={end}
        onPointerLeave={end}
      />
      <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={clear}>{t.clearSignature}</Button>
    </div>
  );
}

/**
 * FLT-011: the driver's trip page. Big buttons, one screen, works offline:
 * every tap goes into a queue on the phone and is sent when there is signal
 * (each with its own reference, so a resend records once).
 *
 * Follow-ups: English, Pidgin or Hausa (kept on the phone); photos of the
 * loading ticket, seals and signed delivery note; the driver's trip money
 * (advanced, spent, balance) and expenses with a receipt photo. Photos wait
 * in the queue like any tap and are uploaded first when the item is sent.
 */
export function DriverTripApp({ token, initial }: { token: string; initial: Card }) {
  const base = `/api/tenant/driver-trip/${encodeURIComponent(token)}`;
  const storeKey = `opstrack-driver-queue:${token.slice(-24)}`;
  const [lang, setLang] = useState<DriverLang>("en");
  const t = DRIVER_TEXT[lang];
  const [card, setCard] = useState<Card>(initial);
  const [queue, setQueue] = useState<Queued[]>([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [loading, setLoading] = useState<{ ticket: string; seals: string; ticketPhotos: string[]; sealPhotos: string[] } | null>(null);
  const [pod, setPod] = useState<{ deliveryId: string; receiverName: string; receiverPhone: string; litres: string; note: string; signature: string | null; photos: string[] } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<{ type: string; location: string; description: string } | null>(null);
  const [expense, setExpense] = useState<{ category: string; amount: string; note: string; photos: string[] } | null>(null);
  const flushing = useRef(false);
  /** The queue itself; state only mirrors it for the screen. Loaded from the phone on first use. */
  const queueRef = useRef<Queued[] | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(LANG_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the phone's saved choice is only readable after mount
      if (saved === "en" || saved === "pcm" || saved === "ha") setLang(saved);
    } catch {
      /* private mode: English */
    }
  }, []);
  const chooseLang = (l: DriverLang) => {
    setLang(l);
    try {
      localStorage.setItem(LANG_KEY, l);
    } catch {
      /* private mode */
    }
  };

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
    const retryable = (st: number | undefined) => st === undefined || st >= 500 || st === 429 || st === 408;
    try {
      save(current());
      // Items added while sending go out in the same run.
      const tried = new Set<string>();
      let next: Queued | undefined;
      outer: while ((next = current().find((x) => !x.error && !tried.has(x.id)))) {
        let item = next;
        tried.add(item.id);
        // Photos first; each uploaded photo is saved on the item, so a retry never uploads it twice.
        for (let i = 0; i < (item.photos?.length ?? 0); i++) {
          const ph = item.photos![i];
          if (ph.url || !ph.dataUrl) continue;
          const up = await apiPost<{ url: string }>(`${base}/photos`, { purpose: ph.purpose, dataUrl: ph.dataUrl }, { idempotencyKey: false });
          if (up.error || !up.data?.url) {
            if (retryable(up.error?.status)) break outer;
            const message = up.error?.message ?? t.photoFailed;
            save(current().map((x) => (x.id === item.id ? { ...x, error: message } : x)));
            continue outer;
          }
          const photos = item.photos!.map((p, j) => (j === i ? { purpose: p.purpose, label: p.label, field: p.field, url: up.data!.url } : p));
          item = { ...item, photos };
          const updated = item;
          save(current().map((x) => (x.id === updated.id ? updated : x)));
        }
        const done = (item.photos ?? []).filter((p) => p.url);
        const body: Record<string, unknown> = { ...item.body };
        const list = done.filter((p) => p.field === "photos").map((p) => ({ label: p.label, url: p.url! }));
        if (list.length) body.photos = list;
        const receipt = done.find((p) => p.field === "receiptRef");
        if (receipt) body.receiptRef = receipt.url;
        const res = await apiPost(`${base}/${item.kind}`, body, { idempotencyKey: false });
        const st = res.error?.status;
        if (!res.error) {
          save(current().filter((x) => x.id !== item.id));
          sent++;
        } else if (retryable(st)) {
          break; // no signal or server busy: try again later, in order
        } else {
          save(current().map((x) => (x.id === item.id ? { ...x, error: res.error!.message } : x)));
        }
      }
    } finally {
      flushing.current = false;
    }
    if (sent) {
      setNotice(fill(t.sent, { n: sent }));
      await refresh();
    }
  }, [base, current, refresh, save, t]);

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
    setNotice(navigator.onLine ? t.sending : t.savedOffline);
    await flush();
  };

  const photoList = (dataUrls: string[], purpose: Purpose, label: string, field: PendingPhoto["field"] = "photos"): PendingPhoto[] =>
    dataUrls.map((dataUrl, i) => ({ purpose, label: dataUrls.length > 1 ? `${label} ${i + 1}` : label, field, dataUrl }));

  const checkIn = async (stage: Stage, extra: Record<string, unknown> = {}, photos: PendingPhoto[] = []) => {
    setBusy(stage);
    const where = await locate();
    await enqueue({ kind: "check-ins", label: t[`done_${stage}`], body: { stage, at: new Date().toISOString(), clientRef: ref(), ...(where ?? {}), ...extra }, ...(photos.length ? { photos } : {}) });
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
      label: fill(t.deliveryTo, { name: pod.receiverName }),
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
      ...(pod.photos.length ? { photos: photoList(pod.photos, "POD", "Delivery note") } : {}),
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
      label: t[`problem_${problem.type as (typeof PROBLEMS)[number]}`] ?? t.reportProblem,
      body: { clientRef: ref(), at: new Date().toISOString(), type: problem.type, location: problem.location || null, description: problem.description, ...(where ? { latitude: where.latitude, longitude: where.longitude } : {}) },
    });
    setProblem(null);
    setBusy(null);
  };

  const submitExpense = async () => {
    if (!expense) return;
    const amount = Number(expense.amount);
    if (!(amount > 0)) return;
    setBusy("EXPENSE");
    const what = t[`cat_${expense.category as (typeof CATEGORIES)[number]}`];
    await enqueue({
      kind: "expenses",
      label: `${fill(t.expenseLabel, { what })} ${naira(amount)}`,
      body: { clientRef: ref(), at: new Date().toISOString(), category: expense.category, amount, note: expense.note || null },
      ...(expense.photos.length ? { photos: photoList(expense.photos.slice(0, 1), "RECEIPT", "Receipt", "receiptRef") } : {}),
    });
    setExpense(null);
    setBusy(null);
  };

  const closed = card.status !== "IN_TRANSIT";
  const pending = queue.filter((q) => !q.error);
  const failed = queue.filter((q) => q.error);
  const cash = card.cash;
  const canSpend = card.status !== "CANCELLED" && !!cash && !cash.settled;

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 p-4">
      <nav aria-label={t.language} className="flex justify-end gap-1 text-sm">
        {DRIVER_LANGS.map(([code, name]) => (
          <Button key={code} type="button" size="sm" variant={lang === code ? "secondary" : "ghost"} aria-pressed={lang === code} lang={code === "pcm" ? "pcm" : code} onClick={() => chooseLang(code)}>
            {name}
          </Button>
        ))}
      </nav>

      <header className="space-y-1">
        <p className="text-sm text-muted-foreground">{card.company}{card.reference ? ` · ${card.reference}` : ""}</p>
        <h1 className="text-2xl font-semibold">{card.product} {card.litres.toLocaleString("en-NG")} L</h1>
        <p>{card.from ?? "Depot"} → {card.to}</p>
        <p className="text-sm text-muted-foreground">{card.truck ?? "Truck"}{card.driver ? ` · ${card.driver}` : ""}</p>
      </header>

      <div role="status" aria-live="polite" className="text-sm">
        {!online && <p className="rounded-md bg-muted p-2">{t.noSignal}</p>}
        {pending.length > 0 && <p className="rounded-md bg-muted p-2">{fill(t.waiting, { n: pending.length })} {pending.map((q) => q.label).join(", ")}</p>}
        {notice && <p className="p-1 text-muted-foreground">{notice}</p>}
        {failed.map((f) => (
          <p key={f.id} className="rounded-md border border-destructive p-2">{f.label}: {f.error}</p>
        ))}
      </div>

      {closed ? (
        <p className="rounded-md border p-3">{t.closed}</p>
      ) : (
        <section aria-label={t.stage_AT_DEPOT} className="grid gap-3">
          {card.stages.map((s) => (
            <Button
              key={s.stage}
              size="lg"
              className="h-14 justify-between text-base"
              variant={s.at ? "outline" : "default"}
              disabled={busy !== null || !!s.at}
              onClick={() => (s.stage === "LOADED" ? setLoading({ ticket: "", seals: "", ticketPhotos: [], sealPhotos: [] }) : checkIn(s.stage))}
            >
              <span>{s.at ? `${t[`done_${s.stage}`]} ✓` : t[`stage_${s.stage}`]}</span>
              <span className="text-sm font-normal">{s.at ? when(s.at) : busy === s.stage ? t.gettingLocation : ""}</span>
            </Button>
          ))}
        </section>
      )}

      {loading && (
        <section aria-label={t.done_LOADED} className="grid gap-3 rounded-md border p-3">
          <div className="grid gap-1">
            <Label htmlFor="dt-ticket">{t.ticket}</Label>
            <Input id="dt-ticket" value={loading.ticket} onChange={(e) => setLoading({ ...loading, ticket: e.target.value })} />
          </div>
          <PhotoPicker t={t} label={t.photoTicket} photos={loading.ticketPhotos} max={1} onChange={(ticketPhotos) => setLoading((l) => (l ? { ...l, ticketPhotos } : l))} />
          <div className="grid gap-1">
            <Label htmlFor="dt-seals">{t.seals}</Label>
            <Input id="dt-seals" value={loading.seals} onChange={(e) => setLoading({ ...loading, seals: e.target.value })} />
          </div>
          <PhotoPicker t={t} label={t.photoSeals} photos={loading.sealPhotos} max={2} onChange={(sealPhotos) => setLoading((l) => (l ? { ...l, sealPhotos } : l))} />
          <div className="flex gap-2">
            <Button
              className="flex-1"
              onClick={async () => {
                const seals = loading.seals.split(/[,\n]/).map((x) => x.trim()).filter(Boolean).slice(0, 20);
                const photos = [...photoList(loading.ticketPhotos, "LOADING_TICKET", "Loading ticket"), ...photoList(loading.sealPhotos, "SEAL", "Seals")];
                setLoading(null);
                await checkIn("LOADED", { loadingTicket: loading.ticket.trim() || null, seals }, photos);
              }}
            >
              {t.sendLoaded}
            </Button>
            <Button variant="outline" onClick={() => setLoading(null)}>{t.cancel}</Button>
          </div>
        </section>
      )}

      {card.status !== "CANCELLED" && !pod && (
        <Button size="lg" variant="secondary" className="h-14 text-base" onClick={() => setPod({ deliveryId: card.drops.length === 1 ? card.drops[0].id : "", receiverName: "", receiverPhone: "", litres: "", note: "", signature: null, photos: [] })}>
          {t.pod}
        </Button>
      )}

      {pod && (
        <section aria-label={t.pod} className="grid gap-3 rounded-md border p-3">
          {card.drops.length > 1 && (
            <div className="grid gap-1">
              <Label htmlFor="dt-drop">{t.whichDrop}</Label>
              <select id="dt-drop" className="h-10 rounded-md border bg-background px-2" value={pod.deliveryId} onChange={(e) => setPod({ ...pod, deliveryId: e.target.value })}>
                <option value="">{t.notSure}</option>
                {card.drops.map((d) => <option key={d.id} value={d.id}>{d.to} · {d.litres.toLocaleString("en-NG")} L</option>)}
              </select>
            </div>
          )}
          <div className="grid gap-1">
            <Label htmlFor="dt-rname">{t.receiverName}</Label>
            <Input id="dt-rname" autoComplete="name" value={pod.receiverName} onChange={(e) => setPod({ ...pod, receiverName: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-rphone">{t.receiverPhone}</Label>
            <Input id="dt-rphone" type="tel" inputMode="tel" value={pod.receiverPhone} onChange={(e) => setPod({ ...pod, receiverPhone: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-litres">{t.litresReceived}</Label>
            <Input id="dt-litres" inputMode="decimal" value={pod.litres} onChange={(e) => setPod({ ...pod, litres: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label>{t.signHere}</Label>
            <SignaturePad t={t} onChange={(signature) => setPod((p) => (p ? { ...p, signature } : p))} />
          </div>
          <PhotoPicker t={t} label={t.photoPod} photos={pod.photos} onChange={(photos) => setPod((p) => (p ? { ...p, photos } : p))} />
          <div className="grid gap-1">
            <Label htmlFor="dt-note">{t.note}</Label>
            <Textarea id="dt-note" value={pod.note} onChange={(e) => setPod({ ...pod, note: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy !== null || pod.receiverName.trim().length < 2} onClick={submitPod}>{t.sendPod}</Button>
            <Button variant="outline" onClick={() => setPod(null)}>{t.cancel}</Button>
          </div>
        </section>
      )}

      {!closed && !problem && (
        <Button size="lg" variant="outline" className="h-12 text-base" onClick={() => setProblem({ type: "BREAKDOWN", location: "", description: "" })}>
          {t.reportProblem}
        </Button>
      )}

      {problem && (
        <section aria-label={t.reportProblem} className="grid gap-3 rounded-md border p-3">
          <div className="grid gap-1">
            <Label htmlFor="dt-ptype">{t.whatHappened}</Label>
            <select id="dt-ptype" className="h-10 rounded-md border bg-background px-2" value={problem.type} onChange={(e) => setProblem({ ...problem, type: e.target.value })}>
              {PROBLEMS.map((v) => <option key={v} value={v}>{t[`problem_${v}`]}</option>)}
            </select>
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-pwhere">{t.where}</Label>
            <Input id="dt-pwhere" value={problem.location} onChange={(e) => setProblem({ ...problem, location: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor="dt-pdesc">{t.tellDispatch}</Label>
            <Textarea id="dt-pdesc" value={problem.description} onChange={(e) => setProblem({ ...problem, description: e.target.value })} />
          </div>
          <p className="text-xs text-muted-foreground">{t.locationNote}</p>
          <div className="flex gap-2">
            <Button className="flex-1" disabled={busy !== null || problem.description.trim().length < 5} onClick={submitProblem}>{t.sendToDispatch}</Button>
            <Button variant="outline" onClick={() => setProblem(null)}>{t.cancel}</Button>
          </div>
        </section>
      )}

      {cash && (cash.advanced > 0 || cash.spent > 0 || canSpend) && (
        <section aria-label={t.money} className="grid gap-2 rounded-md border p-3 text-sm">
          <h2 className="font-medium">{t.money}</h2>
          <dl className="grid grid-cols-2 gap-x-2 gap-y-1">
            <dt className="text-muted-foreground">{t.advanced}</dt>
            <dd className="text-right tabular-nums">{naira(cash.advanced)}</dd>
            <dt className="text-muted-foreground">{t.spent}</dt>
            <dd className="text-right tabular-nums">{naira(cash.spent)}</dd>
            <dt className="font-medium">{cash.balance >= 0 ? t.youHandBack : t.owedToYou}</dt>
            <dd className="text-right font-medium tabular-nums">{naira(Math.abs(cash.balance))}</dd>
          </dl>
          {cash.mine.length > 0 && (
            <ul className="text-muted-foreground">
              {cash.mine.map((m, i) => (
                <li key={i} className={m.voided ? "line-through" : undefined}>
                  {t[`cat_${m.category as (typeof CATEGORIES)[number]}`] ?? m.category} · {naira(m.amount)} · {when(m.at)}
                  {!m.receipt ? ` · ${t.noReceipt}` : ""}
                  {m.voided ? ` · ${t.removedByDispatch}` : ""}
                </li>
              ))}
            </ul>
          )}
          {cash.settled && <p>{t.moneySettled}</p>}
          {canSpend && !expense && (
            <Button variant="outline" onClick={() => setExpense({ category: "DIESEL", amount: "", note: "", photos: [] })}>{t.addExpense}</Button>
          )}
          {expense && (
            <div className="grid gap-3">
              <div className="grid gap-1">
                <Label htmlFor="dt-ecat">{t.whatFor}</Label>
                <select id="dt-ecat" className="h-10 rounded-md border bg-background px-2" value={expense.category} onChange={(e) => setExpense({ ...expense, category: e.target.value })}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{t[`cat_${c}`]}</option>)}
                </select>
              </div>
              <div className="grid gap-1">
                <Label htmlFor="dt-eamount">{t.amount}</Label>
                <Input id="dt-eamount" inputMode="decimal" value={expense.amount} onChange={(e) => setExpense({ ...expense, amount: e.target.value })} />
              </div>
              <PhotoPicker t={t} label={t.photoReceipt} photos={expense.photos} max={1} onChange={(photos) => setExpense((x) => (x ? { ...x, photos } : x))} />
              <div className="grid gap-1">
                <Label htmlFor="dt-enote">{t.note}</Label>
                <Input id="dt-enote" value={expense.note} onChange={(e) => setExpense({ ...expense, note: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <Button className="flex-1" disabled={busy !== null || !(Number(expense.amount) > 0)} onClick={submitExpense}>{t.send}</Button>
                <Button variant="outline" onClick={() => setExpense(null)}>{t.cancel}</Button>
              </div>
            </div>
          )}
        </section>
      )}

      {card.pods.length > 0 && (
        <section aria-label={t.delivered} className="text-sm">
          <h2 className="font-medium">{t.delivered}</h2>
          <ul className="text-muted-foreground">
            {card.pods.map((p, i) => <li key={i}>{p.receiverName}{p.litres !== null ? ` · ${p.litres.toLocaleString("en-NG")} L` : ""} · {when(p.at)}</li>)}
          </ul>
        </section>
      )}
    </main>
  );
}
