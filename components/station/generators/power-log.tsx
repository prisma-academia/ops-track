"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, Pencil, Play, Square, Trash2, Zap } from "lucide-react";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Litres, Money, useConfirm } from "@/components/ds";

/**
 * STN-013 (`todov1/13` S8): the station's generators and power log. Start and
 * stop runs as they happen (or log a finished run from the paper book), log
 * every refuel with its cost, and take hour-meter readings. The month so far
 * is shown per generator; the monthly report is one click away.
 */

type Reason = "GRID_OUTAGE" | "SCHEDULED" | "TEST" | "MAINTENANCE" | "OTHER";
type Gen = {
  id: string;
  name: string;
  ratingKva: number | null;
  fuel: "DIESEL" | "PETROL" | "GAS";
  expectedLitresPerHour: number | null;
  status: "ACTIVE" | "RETIRED";
  lastHourMeter: number | null;
  running: { logId: string; startedAt: string; hourMeterStart: number | null; reason: Reason | null } | null;
  month: { runs: number; hours: number; outageHours: number; litres: number; cost: number; litresPerHour: number | null };
};
type Log = {
  id: string;
  generator: string;
  kind: "RUN" | "REFUEL" | "READING";
  startedAt: string;
  endedAt: string | null;
  hourMeterStart: number | null;
  hourMeterEnd: number | null;
  hours: number | null;
  hoursFromMeter: boolean | null;
  reason: Reason | null;
  litres: number | null;
  amount: number | null;
  expenseId: string | null;
  meterResetReason: string | null;
  note: string | null;
  recordedBy: string;
};
type Board = {
  month: string;
  generators: Gen[];
  monthTotals: { runs: number; hours: number; outageHours: number; outageDays: number; litres: number; cost: number; litresSold: number; costPerLitreSold: number | null } | null;
  logs: Log[];
  unlinkedExpenses: { id: string; amount: number; description: string; createdAt: string; status: string }[];
};

const REASONS: Record<Reason, string> = { GRID_OUTAGE: "Grid outage", SCHEDULED: "Scheduled", TEST: "Test run", MAINTENANCE: "Maintenance", OTHER: "Other" };
const FUEL: Record<Gen["fuel"], string> = { DIESEL: "Diesel", PETROL: "Petrol", GAS: "Gas" };
const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const num = (v: string) => (v.trim() === "" ? null : Number(v));
/** A datetime-local value (local time) as an ISO instant, or undefined when empty. */
const isoOf = (v: string) => (v ? new Date(v).toISOString() : undefined);
/** An ISO instant as a datetime-local value (local time). */
const localOf = (iso: string | null) => {
  if (!iso) return "";
  const d = new Date(iso);
  const p = (v: number) => String(v).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const str = (v: number | null) => (v === null ? "" : String(v));
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

type Entry = "RUN" | "REFUEL" | "READING";

export function PowerLog({ stationId, canOperate, canManage }: { stationId: string; canOperate: boolean; canManage: boolean }) {
  const base = `/api/tenant/stations/${stationId}`;
  const [board, setBoard] = useState<Board | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, confirmDialog] = useConfirm();
  // Start / stop inline forms, keyed by generator.
  const [startFor, setStartFor] = useState<{ id: string; reason: Reason; meter: string } | null>(null);
  const [stopFor, setStopFor] = useState<{ id: string; logId: string; meter: string } | null>(null);
  // The entry form below the table.
  const [entry, setEntry] = useState<Entry>("REFUEL");
  const [form, setForm] = useState({ generatorId: "", from: "", to: "", meterStart: "", meterEnd: "", reason: "GRID_OUTAGE" as Reason, litres: "", unitPrice: "", amount: "", expenseId: "", meter: "", resetReason: "", note: "" });
  const [adding, setAdding] = useState(false);
  const [gen, setGen] = useState({ name: "", ratingKva: "", fuel: "DIESEL" as Gen["fuel"], expected: "", meter: "" });
  // STN-013: correcting an entry in place (managers).
  const [editFor, setEditFor] = useState<{ log: Log; from: string; to: string; meterStart: string; meterEnd: string; reason: Reason; litres: string; amount: string; resetReason: string; note: string; why: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Board>(`${base}/generators`);
    if (res.error) setMessage({ ok: false, text: res.error.message });
    else if (res.data) setBoard(res.data);
  }, [base]);

  useEffect(() => {
    let live = true;
    void apiGet<Board>(`${base}/generators`).then((res) => {
      if (!live) return;
      if (res.error) setMessage({ ok: false, text: res.error.message });
      else if (res.data) setBoard(res.data);
    });
    return () => {
      live = false;
    };
  }, [base]);

  async function run<T>(call: () => Promise<{ data: T | null; error: { message: string } | null }>, done: string) {
    setBusy(true);
    setMessage(null);
    const res = await call();
    setBusy(false);
    if (res.error) {
      setMessage({ ok: false, text: res.error.message });
      return false;
    }
    setMessage({ ok: true, text: done });
    await load();
    return true;
  }

  async function start() {
    if (!startFor) return;
    const ok = await run(() => apiPost(`${base}/generator-logs`, { kind: "RUN", generatorId: startFor.id, reason: startFor.reason, hourMeterStart: num(startFor.meter) }), "Run started.");
    if (ok) setStartFor(null);
  }

  async function stop() {
    if (!stopFor) return;
    const ok = await run(() => apiPost<{ log: { hours: number; hoursFromMeter: boolean } }>(`${base}/generator-logs/${stopFor.logId}`, { hourMeterEnd: num(stopFor.meter) }), "Run stopped.");
    if (ok) setStopFor(null);
  }

  async function saveEntry(e: React.FormEvent) {
    e.preventDefault();
    const common = { generatorId: form.generatorId, meterResetReason: form.resetReason || null, note: form.note || null };
    const body =
      entry === "RUN"
        ? { kind: "RUN", ...common, startedAt: isoOf(form.from), endedAt: isoOf(form.to), hourMeterStart: num(form.meterStart), hourMeterEnd: num(form.meterEnd), reason: form.reason }
        : entry === "REFUEL"
          ? { kind: "REFUEL", ...common, at: isoOf(form.from), litres: Number(form.litres), unitPrice: num(form.unitPrice), amount: num(form.amount), hourMeter: num(form.meter), expenseId: form.expenseId || null }
          : { kind: "READING", ...common, at: isoOf(form.from), hourMeter: Number(form.meter) };
    const ok = await run(() => apiPost(`${base}/generator-logs`, body), entry === "RUN" ? "Run logged." : entry === "REFUEL" ? "Refuel logged." : "Reading saved.");
    if (ok) setForm((f) => ({ ...f, from: "", to: "", meterStart: "", meterEnd: "", litres: "", unitPrice: "", amount: "", expenseId: "", meter: "", resetReason: "", note: "" }));
  }

  async function addGenerator(e: React.FormEvent) {
    e.preventDefault();
    const ok = await run(
      () => apiPost(`${base}/generators`, { name: gen.name, ratingKva: num(gen.ratingKva), fuel: gen.fuel, expectedLitresPerHour: num(gen.expected), hourMeter: num(gen.meter) }),
      `${gen.name} added.`,
    );
    if (ok) {
      setGen({ name: "", ratingKva: "", fuel: "DIESEL", expected: "", meter: "" });
      setAdding(false);
    }
  }

  async function setStatus(g: Gen, status: Gen["status"]) {
    if (status === "RETIRED" && !(await confirm({ title: `Retire ${g.name}?`, description: "It stays in past reports, but nothing new can be logged against it. You can reactivate it later.", confirmLabel: "Retire" }))) return;
    await run(() => apiPatch(`${base}/generators/${g.id}`, { status }), status === "RETIRED" ? `${g.name} retired.` : `${g.name} reactivated.`);
  }

  function startEdit(l: Log) {
    setEditFor({
      log: l,
      from: localOf(l.startedAt),
      to: localOf(l.endedAt),
      meterStart: str(l.hourMeterStart),
      meterEnd: str(l.hourMeterEnd),
      reason: l.reason ?? "GRID_OUTAGE",
      litres: str(l.litres),
      amount: str(l.amount),
      resetReason: l.meterResetReason ?? "",
      note: l.note ?? "",
      why: "",
    });
  }

  async function saveEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editFor) return;
    const l = editFor.log;
    const common = { startedAt: isoOf(editFor.from), meterResetReason: editFor.resetReason || null, note: editFor.note || null, editReason: editFor.why };
    const body =
      l.kind === "RUN"
        ? { ...common, ...(l.endedAt ? { endedAt: isoOf(editFor.to), hourMeterEnd: num(editFor.meterEnd) } : {}), hourMeterStart: num(editFor.meterStart), reason: editFor.reason }
        : l.kind === "REFUEL"
          ? { ...common, litres: Number(editFor.litres), amount: num(editFor.amount), hourMeterEnd: num(editFor.meterEnd) }
          : { ...common, hourMeterEnd: Number(editFor.meterEnd) };
    const ok = await run(() => apiPatch(`${base}/generator-logs/${l.id}`, body), "Entry corrected.");
    if (ok) setEditFor(null);
  }

  async function remove(l: Log) {
    if (!(await confirm({ title: "Remove this entry?", description: `${l.generator}: ${l.kind === "RUN" ? "run" : l.kind === "REFUEL" ? "refuel" : "meter reading"} of ${when(l.startedAt)}. The removal is audited.`, confirmLabel: "Remove", destructive: true }))) return;
    await run(() => apiDelete(`${base}/generator-logs/${l.id}`), "Entry removed.");
  }

  if (!board) return null;
  const active = board.generators.filter((g) => g.status === "ACTIVE");
  const t = board.monthTotals;
  const litres = Number(form.litres);
  const pricePreview = form.amount === "" && form.unitPrice !== "" && litres > 0 ? Number(form.unitPrice) * litres : null;

  return (
    <Card>
      {confirmDialog}
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Generators &amp; power log</CardTitle>
          <CardDescription>
            Log every run, refuel and meter reading. {monthLabel(board.month)} so far:{" "}
            {t && t.runs ? (
              <>
                {t.hours} h run ({t.outageHours} h in grid outages), <Litres value={t.litres} decimals={0} /> put in, <Money value={t.cost} decimals={0} />
                {t.costPerLitreSold !== null ? <> (<Money value={t.costPerLitreSold} decimals={2} /> per litre sold)</> : null}.
              </>
            ) : (
              "nothing logged yet."
            )}
          </CardDescription>
        </div>
        <div className="flex gap-2">
          {canManage ? (
            <Button size="sm" variant="outline" onClick={() => setAdding((v) => !v)}>
              Add generator
            </Button>
          ) : null}
          <Button size="sm" variant="outline" asChild>
            <a href={`/admin/station/power-report?stationId=${stationId}`}>Monthly report</a>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {adding && canManage ? (
          <form onSubmit={addGenerator} className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3" aria-label="Add generator">
            <Field id={`gen-name-${stationId}`} label="Name">
              <Input id={`gen-name-${stationId}`} className="w-40" required maxLength={60} placeholder="e.g. Main 60 kVA" value={gen.name} onChange={(e) => setGen((g) => ({ ...g, name: e.target.value }))} />
            </Field>
            <Field id={`gen-kva-${stationId}`} label="Rating (kVA)">
              <Input id={`gen-kva-${stationId}`} className="w-24" inputMode="decimal" value={gen.ratingKva} onChange={(e) => setGen((g) => ({ ...g, ratingKva: e.target.value }))} />
            </Field>
            <Field id={`gen-fuel-${stationId}`} label="Fuel">
              <Select value={gen.fuel} onValueChange={(v) => setGen((g) => ({ ...g, fuel: v as Gen["fuel"] }))}>
                <SelectTrigger id={`gen-fuel-${stationId}`} className="w-28"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(FUEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field id={`gen-exp-${stationId}`} label="Expected L/h">
              <Input id={`gen-exp-${stationId}`} className="w-24" inputMode="decimal" value={gen.expected} onChange={(e) => setGen((g) => ({ ...g, expected: e.target.value }))} />
            </Field>
            <Field id={`gen-meter-${stationId}`} label="Hour meter now">
              <Input id={`gen-meter-${stationId}`} className="w-28" inputMode="decimal" value={gen.meter} onChange={(e) => setGen((g) => ({ ...g, meter: e.target.value }))} />
            </Field>
            <Button type="submit" size="sm" disabled={busy || !gen.name.trim()}>Save</Button>
          </form>
        ) : null}

        {board.generators.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="p-2 font-medium">Generator</th>
                  <th className="p-2 font-medium">Now</th>
                  <th className="p-2 text-right font-medium">Hour meter</th>
                  <th className="p-2 text-right font-medium">Hours (month)</th>
                  <th className="p-2 text-right font-medium">Litres (month)</th>
                  <th className="p-2 text-right font-medium">L/h</th>
                  <th className="p-2 font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {board.generators.map((g) => (
                  <tr key={g.id} className={g.status === "RETIRED" ? "text-muted-foreground" : undefined}>
                    <td className="p-2">
                      {g.name}
                      <span className="block text-xs text-muted-foreground">
                        {[g.ratingKva ? `${g.ratingKva} kVA` : null, FUEL[g.fuel], g.expectedLitresPerHour ? `expects ${g.expectedLitresPerHour} L/h` : null].filter(Boolean).join(" · ")}
                      </span>
                    </td>
                    <td className="p-2 whitespace-nowrap">
                      {g.status === "RETIRED" ? (
                        "Retired"
                      ) : g.running ? (
                        <span className="inline-flex items-center gap-1 font-medium text-amber-700 dark:text-amber-400"><Zap className="size-4" aria-hidden />Running since {when(g.running.startedAt)}</span>
                      ) : (
                        "Off"
                      )}
                    </td>
                    <td className="p-2 text-right font-mono">{g.lastHourMeter ?? "—"}</td>
                    <td className="p-2 text-right font-mono">{g.month.hours}</td>
                    <td className="p-2 text-right"><Litres value={g.month.litres} decimals={0} /></td>
                    <td className="p-2 text-right font-mono">{g.month.litresPerHour ?? "—"}</td>
                    <td className="p-2">
                      <div className="flex justify-end gap-2">
                        {canOperate && g.status === "ACTIVE" ? (
                          g.running ? (
                            <Button size="sm" variant="outline" onClick={() => setStopFor({ id: g.id, logId: g.running!.logId, meter: "" })}><Square className="size-4" aria-hidden />Stop</Button>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => setStartFor({ id: g.id, reason: "GRID_OUTAGE", meter: g.lastHourMeter === null ? "" : String(g.lastHourMeter) })}><Play className="size-4" aria-hidden />Start</Button>
                          )
                        ) : null}
                        {canManage ? (
                          <Button size="sm" variant="ghost" onClick={() => setStatus(g, g.status === "ACTIVE" ? "RETIRED" : "ACTIVE")}>{g.status === "ACTIVE" ? "Retire" : "Reactivate"}</Button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No generators yet.{canManage ? " Add the station's generator to start its power log." : " Ask a manager to add the station's generator."}</p>
        )}

        {startFor ? (
          <div className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3" role="group" aria-label="Start a run">
            <p className="w-full text-sm font-medium">Start {board.generators.find((g) => g.id === startFor.id)?.name}</p>
            <Field id={`start-reason-${stationId}`} label="Why">
              <Select value={startFor.reason} onValueChange={(v) => setStartFor((s) => (s ? { ...s, reason: v as Reason } : s))}>
                <SelectTrigger id={`start-reason-${stationId}`} className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(REASONS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field id={`start-meter-${stationId}`} label="Hour meter (optional)">
              <Input id={`start-meter-${stationId}`} className="w-32" inputMode="decimal" value={startFor.meter} onChange={(e) => setStartFor((s) => (s ? { ...s, meter: e.target.value } : s))} />
            </Field>
            <Button size="sm" disabled={busy} onClick={start}>Start now</Button>
            <Button size="sm" variant="ghost" onClick={() => setStartFor(null)}>Cancel</Button>
          </div>
        ) : null}

        {stopFor ? (
          <div className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3" role="group" aria-label="Stop the run">
            <p className="w-full text-sm font-medium">Stop {board.generators.find((g) => g.id === stopFor.id)?.name}</p>
            <Field id={`stop-meter-${stationId}`} label="Hour meter (optional)">
              <Input id={`stop-meter-${stationId}`} className="w-32" inputMode="decimal" value={stopFor.meter} onChange={(e) => setStopFor((s) => (s ? { ...s, meter: e.target.value } : s))} />
            </Field>
            <Button size="sm" disabled={busy} onClick={stop}>Stop now</Button>
            <Button size="sm" variant="ghost" onClick={() => setStopFor(null)}>Cancel</Button>
          </div>
        ) : null}

        {canOperate && active.length ? (
          <form onSubmit={saveEntry} className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3" aria-label="Log an entry">
            <Field id={`pl-kind-${stationId}`} label="Log">
              <Select value={entry} onValueChange={(v) => setEntry(v as Entry)}>
                <SelectTrigger id={`pl-kind-${stationId}`} className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="REFUEL">Refuel</SelectItem>
                  <SelectItem value="RUN">Finished run</SelectItem>
                  <SelectItem value="READING">Meter reading</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field id={`pl-gen-${stationId}`} label="Generator">
              <Select value={form.generatorId} onValueChange={(v) => setForm((f) => ({ ...f, generatorId: v }))}>
                <SelectTrigger id={`pl-gen-${stationId}`} className="w-40"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{active.map((g) => <SelectItem key={g.id} value={g.id}>{g.name}</SelectItem>)}</SelectContent>
              </Select>
            </Field>
            <Field id={`pl-from-${stationId}`} label={entry === "RUN" ? "Started" : "When (blank = now)"}>
              <Input id={`pl-from-${stationId}`} type="datetime-local" required={entry === "RUN"} className="w-52" value={form.from} onChange={(e) => setForm((f) => ({ ...f, from: e.target.value }))} />
            </Field>
            {entry === "RUN" ? (
              <>
                <Field id={`pl-to-${stationId}`} label="Stopped">
                  <Input id={`pl-to-${stationId}`} type="datetime-local" required className="w-52" value={form.to} onChange={(e) => setForm((f) => ({ ...f, to: e.target.value }))} />
                </Field>
                <Field id={`pl-ms-${stationId}`} label="Meter at start">
                  <Input id={`pl-ms-${stationId}`} className="w-28" inputMode="decimal" value={form.meterStart} onChange={(e) => setForm((f) => ({ ...f, meterStart: e.target.value }))} />
                </Field>
                <Field id={`pl-me-${stationId}`} label="Meter at stop">
                  <Input id={`pl-me-${stationId}`} className="w-28" inputMode="decimal" value={form.meterEnd} onChange={(e) => setForm((f) => ({ ...f, meterEnd: e.target.value }))} />
                </Field>
                <Field id={`pl-reason-${stationId}`} label="Why">
                  <Select value={form.reason} onValueChange={(v) => setForm((f) => ({ ...f, reason: v as Reason }))}>
                    <SelectTrigger id={`pl-reason-${stationId}`} className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(REASONS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              </>
            ) : null}
            {entry === "REFUEL" ? (
              <>
                <Field id={`pl-l-${stationId}`} label="Litres">
                  <Input id={`pl-l-${stationId}`} className="w-24" inputMode="decimal" required value={form.litres} onChange={(e) => setForm((f) => ({ ...f, litres: e.target.value }))} />
                </Field>
                <Field id={`pl-up-${stationId}`} label="Price per litre">
                  <Input id={`pl-up-${stationId}`} className="w-28" inputMode="decimal" value={form.unitPrice} onChange={(e) => setForm((f) => ({ ...f, unitPrice: e.target.value }))} />
                </Field>
                <Field id={`pl-amt-${stationId}`} label="or total paid">
                  <Input id={`pl-amt-${stationId}`} className="w-32" inputMode="decimal" placeholder={pricePreview !== null ? pricePreview.toFixed(2) : undefined} value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))} />
                </Field>
                {board.unlinkedExpenses.length ? (
                  <Field id={`pl-exp-${stationId}`} label="Paid by expense (optional)">
                    <Select value={form.expenseId || "none"} onValueChange={(v) => setForm((f) => ({ ...f, expenseId: v === "none" ? "" : v }))}>
                      <SelectTrigger id={`pl-exp-${stationId}`} className="w-56"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Not linked</SelectItem>
                        {board.unlinkedExpenses.map((x) => (
                          <SelectItem key={x.id} value={x.id}>
                            {new Date(x.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · ₦{x.amount.toLocaleString("en-NG")} · {x.description.slice(0, 30)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                ) : null}
              </>
            ) : null}
            {entry !== "RUN" ? (
              <Field id={`pl-m-${stationId}`} label={entry === "READING" ? "Hour meter" : "Hour meter (optional)"}>
                <Input id={`pl-m-${stationId}`} className="w-28" inputMode="decimal" required={entry === "READING"} value={form.meter} onChange={(e) => setForm((f) => ({ ...f, meter: e.target.value }))} />
              </Field>
            ) : null}
            <Field id={`pl-reset-${stationId}`} label="Meter reset reason (if lower)">
              <Input id={`pl-reset-${stationId}`} className="w-48" maxLength={300} value={form.resetReason} onChange={(e) => setForm((f) => ({ ...f, resetReason: e.target.value }))} />
            </Field>
            <Field id={`pl-note-${stationId}`} label="Note">
              <Input id={`pl-note-${stationId}`} className="w-48" maxLength={500} value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} />
            </Field>
            <Button type="submit" size="sm" disabled={busy || !form.generatorId || (entry === "REFUEL" && !(litres > 0)) || (entry === "READING" && form.meter === "")}>Save</Button>
          </form>
        ) : null}

        {editFor ? (
          <form onSubmit={saveEdit} className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3" aria-label="Correct an entry">
            <p className="w-full text-sm font-medium">
              Correct {editFor.log.generator}: {editFor.log.kind === "RUN" ? "run" : editFor.log.kind === "REFUEL" ? "refuel" : "meter reading"} of {when(editFor.log.startedAt)}
            </p>
            <Field id={`ed-from-${stationId}`} label={editFor.log.kind === "RUN" ? "Started" : "When"}>
              <Input id={`ed-from-${stationId}`} type="datetime-local" required className="w-52" value={editFor.from} onChange={(e) => setEditFor((s) => (s ? { ...s, from: e.target.value } : s))} />
            </Field>
            {editFor.log.kind === "RUN" ? (
              <>
                {editFor.log.endedAt ? (
                  <Field id={`ed-to-${stationId}`} label="Stopped">
                    <Input id={`ed-to-${stationId}`} type="datetime-local" required className="w-52" value={editFor.to} onChange={(e) => setEditFor((s) => (s ? { ...s, to: e.target.value } : s))} />
                  </Field>
                ) : null}
                <Field id={`ed-ms-${stationId}`} label="Meter at start">
                  <Input id={`ed-ms-${stationId}`} className="w-28" inputMode="decimal" value={editFor.meterStart} onChange={(e) => setEditFor((s) => (s ? { ...s, meterStart: e.target.value } : s))} />
                </Field>
                {editFor.log.endedAt ? (
                  <Field id={`ed-me-${stationId}`} label="Meter at stop">
                    <Input id={`ed-me-${stationId}`} className="w-28" inputMode="decimal" value={editFor.meterEnd} onChange={(e) => setEditFor((s) => (s ? { ...s, meterEnd: e.target.value } : s))} />
                  </Field>
                ) : null}
                <Field id={`ed-reason-${stationId}`} label="Why it ran">
                  <Select value={editFor.reason} onValueChange={(v) => setEditFor((s) => (s ? { ...s, reason: v as Reason } : s))}>
                    <SelectTrigger id={`ed-reason-${stationId}`} className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(REASONS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </Field>
              </>
            ) : (
              <>
                {editFor.log.kind === "REFUEL" ? (
                  <>
                    <Field id={`ed-l-${stationId}`} label="Litres">
                      <Input id={`ed-l-${stationId}`} className="w-24" inputMode="decimal" required value={editFor.litres} onChange={(e) => setEditFor((s) => (s ? { ...s, litres: e.target.value } : s))} />
                    </Field>
                    <Field id={`ed-amt-${stationId}`} label="Total paid">
                      <Input id={`ed-amt-${stationId}`} className="w-32" inputMode="decimal" value={editFor.amount} onChange={(e) => setEditFor((s) => (s ? { ...s, amount: e.target.value } : s))} />
                    </Field>
                  </>
                ) : null}
                <Field id={`ed-m-${stationId}`} label={editFor.log.kind === "READING" ? "Hour meter" : "Hour meter (optional)"}>
                  <Input id={`ed-m-${stationId}`} className="w-28" inputMode="decimal" required={editFor.log.kind === "READING"} value={editFor.meterEnd} onChange={(e) => setEditFor((s) => (s ? { ...s, meterEnd: e.target.value } : s))} />
                </Field>
              </>
            )}
            <Field id={`ed-reset-${stationId}`} label="Meter reset reason (if lower)">
              <Input id={`ed-reset-${stationId}`} className="w-48" maxLength={300} value={editFor.resetReason} onChange={(e) => setEditFor((s) => (s ? { ...s, resetReason: e.target.value } : s))} />
            </Field>
            <Field id={`ed-note-${stationId}`} label="Note">
              <Input id={`ed-note-${stationId}`} className="w-48" maxLength={500} value={editFor.note} onChange={(e) => setEditFor((s) => (s ? { ...s, note: e.target.value } : s))} />
            </Field>
            <Field id={`ed-why-${stationId}`} label="Why you're correcting it">
              <Input id={`ed-why-${stationId}`} className="w-56" required minLength={3} maxLength={300} value={editFor.why} onChange={(e) => setEditFor((s) => (s ? { ...s, why: e.target.value } : s))} />
            </Field>
            <Button type="submit" size="sm" disabled={busy || editFor.why.trim().length < 3}>Save correction</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setEditFor(null)}>Cancel</Button>
          </form>
        ) : null}

        {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}

        {board.logs.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="p-2 font-medium">When</th>
                  <th className="p-2 font-medium">Generator</th>
                  <th className="p-2 font-medium">Entry</th>
                  <th className="p-2 text-right font-medium">Meter</th>
                  <th className="p-2 font-medium">By</th>
                  {canManage ? <th className="p-2 font-medium"><span className="sr-only">Correct or remove</span></th> : null}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {board.logs.slice(0, 25).map((l) => (
                  <tr key={l.id}>
                    <td className="p-2 whitespace-nowrap">{when(l.startedAt)}{l.endedAt ? <span className="block text-xs text-muted-foreground">to {when(l.endedAt)}</span> : null}</td>
                    <td className="p-2">{l.generator}</td>
                    <td className="p-2">
                      {l.kind === "RUN" ? (
                        l.endedAt ? (
                          <>Ran {l.hours} h <span className="text-xs text-muted-foreground">({l.hoursFromMeter ? "meter" : "clock"}{l.reason ? ` · ${REASONS[l.reason]}` : ""})</span></>
                        ) : (
                          <span className="font-medium text-amber-700 dark:text-amber-400">Running{l.reason ? ` · ${REASONS[l.reason]}` : ""}</span>
                        )
                      ) : l.kind === "REFUEL" ? (
                        <>
                          <Litres value={l.litres} decimals={0} /> put in{l.amount !== null ? <> · <Money value={l.amount} decimals={0} /></> : <span className="text-xs text-muted-foreground"> · no cost</span>}
                          {l.expenseId ? <span className="text-xs text-muted-foreground"> · linked to expense</span> : null}
                        </>
                      ) : (
                        "Meter reading"
                      )}
                      {l.meterResetReason ? <span className="block text-xs text-amber-700 dark:text-amber-400"><CircleAlert className="mr-1 inline size-3" aria-hidden />Meter reset: {l.meterResetReason}</span> : null}
                      {l.note ? <span className="block text-xs text-muted-foreground">{l.note}</span> : null}
                    </td>
                    <td className="p-2 text-right font-mono whitespace-nowrap">{l.kind === "RUN" ? `${l.hourMeterStart ?? "—"} → ${l.hourMeterEnd ?? "—"}` : (l.hourMeterEnd ?? "—")}</td>
                    <td className="p-2">{l.recordedBy}</td>
                    {canManage ? (
                      <td className="p-2 text-right">
                        <Button size="sm" variant="ghost" aria-label="Correct entry" disabled={busy} onClick={() => startEdit(l)}><Pencil className="size-4" aria-hidden /></Button>
                        <Button size="sm" variant="ghost" aria-label="Remove entry" disabled={busy} onClick={() => remove(l)}><Trash2 className="size-4" aria-hidden /></Button>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      {children}
    </div>
  );
}
