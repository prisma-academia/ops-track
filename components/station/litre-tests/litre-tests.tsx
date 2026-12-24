"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck, Clock, FileText } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { uploadThroughServer } from "@/lib/client-upload";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * STN-011 (US-3.11): litre tests and calibration per nozzle. Each nozzle
 * shows its last result and when the next test is due; a test beyond the
 * tolerance raises an equipment fault on the nozzle. The compliance pack
 * (printable, with a CSV of the log) is one click away.
 */

type NozzleRow = { nozzleId: string; label: string; tank: string; product: string; status: "OK" | "DUE_SOON" | "OVERDUE" | "FAILED" | "NEVER_TESTED"; lastTestedAt: string | null; lastDeviationPct: number | null; nextDueAt: string | null; daysLeft: number | null };
type Test = { id: string; nozzle: string; kind: "LITRE_TEST" | "CALIBRATION"; testedAt: string; pumpLitres: number; measuredLitres: number; deviationPct: number; withinTolerance: boolean; testedBy: string | null; certificateNumber: string | null; certificateUrl: string | null; nextDueAt: string | null; recordedBy: string; ticketId: string | null };
type Board = { tolerancePct: number; testIntervalDays?: number; calibrationIntervalDays?: number; nozzles: NozzleRow[]; summary: { nozzles: number; overdue: number; failed: number; neverTested: number; dueSoon: number }; tests: Test[] };

const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { day: "numeric", month: "short", year: "numeric" });
const date = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const pct = (v: number) => `${v > 0 ? "+" : ""}${v.toFixed(2)}%`;

function NozzleStatus({ r }: { r: NozzleRow }) {
  switch (r.status) {
    case "FAILED":
      return <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400"><CircleAlert className="size-4" aria-hidden />Failed last test</span>;
    case "OVERDUE":
      return <span className="inline-flex items-center gap-1 text-red-700 dark:text-red-400"><Clock className="size-4" aria-hidden />Overdue</span>;
    case "DUE_SOON":
      return <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400"><Clock className="size-4" aria-hidden />Due {r.daysLeft === 0 ? "today" : `in ${r.daysLeft} d`}</span>;
    case "NEVER_TESTED":
      return <span className="text-muted-foreground">Never tested</span>;
    default:
      return <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />OK</span>;
  }
}

export function LitreTests({ stationId, canRecord }: { stationId: string; canRecord: boolean }) {
  const url = `/api/tenant/stations/${stationId}/litre-tests`;
  const [board, setBoard] = useState<Board | null>(null);
  const [form, setForm] = useState({ nozzleId: "", kind: "LITRE_TEST" as "LITRE_TEST" | "CALIBRATION", pump: "20", measured: "", testedBy: "", certificateNumber: "", nextDueAt: "", file: null as File | null });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    const res = await apiGet<Board>(url);
    if (res.error) setMessage({ ok: false, text: res.error.message });
    else if (res.data) setBoard(res.data);
  }, [url]);

  useEffect(() => {
    let live = true;
    void apiGet<Board>(url).then((res) => {
      if (!live) return;
      if (res.error) setMessage({ ok: false, text: res.error.message });
      else if (res.data) setBoard(res.data);
    });
    return () => {
      live = false;
    };
  }, [url]);

  async function record(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setMessage(null);
    let certificateUrl: string | null = null;
    if (form.file) {
      const up = await uploadThroughServer("/api/tenant/upload/direct?kind=receipt", form.file);
      if (!up.ok) {
        setBusy(false);
        return setMessage({ ok: false, text: up.message });
      }
      certificateUrl = up.publicUrl;
    }
    const res = await apiPost<{ test: { deviationPct: number; withinTolerance: boolean } }>(url, {
      nozzleId: form.nozzleId,
      kind: form.kind,
      pumpLitres: Number(form.pump),
      measuredLitres: Number(form.measured),
      testedBy: form.testedBy || null,
      certificateNumber: form.certificateNumber || null,
      certificateUrl,
      nextDueAt: form.nextDueAt || null,
    });
    setBusy(false);
    if (res.error) return setMessage({ ok: false, text: res.error.message });
    const t = res.data!.test;
    setMessage({ ok: t.withinTolerance, text: t.withinTolerance ? `Passed (${pct(t.deviationPct)}).` : `Failed (${pct(t.deviationPct)}): an equipment fault was raised on the nozzle.` });
    setForm((f) => ({ ...f, measured: "", certificateNumber: "", nextDueAt: "", file: null }));
    await load();
  }

  if (!board) return null;
  const s = board.summary;
  const measured = Number(form.measured);
  const preview = form.measured !== "" && Number(form.pump) > 0 ? ((measured - Number(form.pump)) / Number(form.pump)) * 100 : null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <CardTitle>Litre tests &amp; calibration</CardTitle>
          <CardDescription>
            Fill a calibrated measure from each nozzle and record what it holds. Beyond ±{board.tolerancePct}% the nozzle fails. Tests are due every {board.testIntervalDays ?? 30} days and calibration every {board.calibrationIntervalDays ?? 365} days (Settings → Policies).
            {s.nozzles ? ` ${s.nozzles} nozzle${s.nozzles === 1 ? "" : "s"}: ${s.overdue} overdue, ${s.failed} failed, ${s.dueSoon} due soon, ${s.neverTested} never tested.` : ""}
          </CardDescription>
        </div>
        <Button size="sm" variant="outline" asChild>
          <a href={`/admin/station/stations/${stationId}/compliance`}>Compliance pack</a>
        </Button>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {board.nozzles.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="p-2 font-medium">Nozzle</th>
                  <th className="p-2 font-medium">Last test</th>
                  <th className="p-2 text-right font-medium">Deviation</th>
                  <th className="p-2 font-medium">Next due</th>
                  <th className="p-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {board.nozzles.map((r) => (
                  <tr key={r.nozzleId}>
                    <td className="p-2">{r.label}<span className="block text-xs text-muted-foreground">{r.tank} · {r.product}</span></td>
                    <td className="p-2 whitespace-nowrap">{r.lastTestedAt ? when(r.lastTestedAt) : "—"}</td>
                    <td className="p-2 text-right font-mono">{r.lastDeviationPct == null ? "—" : pct(r.lastDeviationPct)}</td>
                    <td className="p-2 whitespace-nowrap">{r.nextDueAt ? date(r.nextDueAt) : "—"}</td>
                    <td className="p-2"><NozzleStatus r={r} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No active nozzles at this station.</p>
        )}

        {canRecord && board.nozzles.length ? (
          <form onSubmit={record} className="flex flex-wrap items-end gap-3 rounded-md border border-border p-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-nozzle-${stationId}`} className="text-xs">Nozzle</Label>
              <Select value={form.nozzleId} onValueChange={(v) => setForm((f) => ({ ...f, nozzleId: v }))}>
                <SelectTrigger id={`lt-nozzle-${stationId}`} className="w-48"><SelectValue placeholder="Choose nozzle" /></SelectTrigger>
                <SelectContent>{board.nozzles.map((r) => <SelectItem key={r.nozzleId} value={r.nozzleId}>{r.label}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-kind-${stationId}`} className="text-xs">Kind</Label>
              <Select value={form.kind} onValueChange={(v) => setForm((f) => ({ ...f, kind: v as "LITRE_TEST" | "CALIBRATION" }))}>
                <SelectTrigger id={`lt-kind-${stationId}`} className="w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="LITRE_TEST">Litre test</SelectItem>
                  <SelectItem value="CALIBRATION">Calibration</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-pump-${stationId}`} className="text-xs">Pump showed (L)</Label>
              <Input id={`lt-pump-${stationId}`} className="w-28" inputMode="decimal" required value={form.pump} onChange={(e) => setForm((f) => ({ ...f, pump: e.target.value }))} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-measured-${stationId}`} className="text-xs">Measure holds (L)</Label>
              <Input id={`lt-measured-${stationId}`} className="w-28" inputMode="decimal" required value={form.measured} onChange={(e) => setForm((f) => ({ ...f, measured: e.target.value }))} />
            </div>
            {preview !== null ? (
              <p className={Math.abs(preview) > board.tolerancePct ? "pb-2 text-xs font-medium text-red-700 dark:text-red-400" : "pb-2 text-xs text-muted-foreground"}>{pct(preview)}</p>
            ) : null}
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-by-${stationId}`} className="text-xs">Tested by</Label>
              <Input id={`lt-by-${stationId}`} className="w-40" placeholder="Staff or officer" value={form.testedBy} onChange={(e) => setForm((f) => ({ ...f, testedBy: e.target.value }))} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-cert-${stationId}`} className="text-xs">Certificate no.</Label>
              <Input id={`lt-cert-${stationId}`} className="w-32" value={form.certificateNumber} onChange={(e) => setForm((f) => ({ ...f, certificateNumber: e.target.value }))} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-file-${stationId}`} className="text-xs">Certificate photo</Label>
              <Input id={`lt-file-${stationId}`} type="file" accept="image/*,application/pdf" className="w-52" onChange={(e) => setForm((f) => ({ ...f, file: e.target.files?.[0] ?? null }))} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`lt-due-${stationId}`} className="text-xs">Next due (optional; default {form.kind === "CALIBRATION" ? (board.calibrationIntervalDays ?? 365) : (board.testIntervalDays ?? 30)} days)</Label>
              <Input id={`lt-due-${stationId}`} type="date" className="w-40" value={form.nextDueAt} onChange={(e) => setForm((f) => ({ ...f, nextDueAt: e.target.value }))} />
            </div>
            <Button type="submit" size="sm" disabled={busy || !form.nozzleId || form.measured === "" || !(Number(form.pump) > 0)}>Save</Button>
          </form>
        ) : null}

        {message ? <p role="status" className={message.ok ? "text-sm text-muted-foreground" : "text-sm text-destructive"}>{message.text}</p> : null}

        {board.tests.length ? (
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="p-2 font-medium">Tested</th>
                  <th className="p-2 font-medium">Nozzle</th>
                  <th className="p-2 text-right font-medium">Pump / measure</th>
                  <th className="p-2 text-right font-medium">Deviation</th>
                  <th className="p-2 font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {board.tests.slice(0, 20).map((t) => (
                  <tr key={t.id}>
                    <td className="p-2 whitespace-nowrap">
                      {when(t.testedAt)}
                      <span className="block text-xs text-muted-foreground">{t.kind === "CALIBRATION" ? "Calibration" : "Litre test"} · {t.testedBy ?? t.recordedBy}</span>
                    </td>
                    <td className="p-2">
                      {t.nozzle}
                      {t.certificateUrl ? (
                        <a href={t.certificateUrl} target="_blank" rel="noreferrer" className="ml-2 inline-flex items-center gap-1 text-xs underline-offset-2 hover:underline"><FileText className="size-3" aria-hidden />{t.certificateNumber ?? "Certificate"}</a>
                      ) : t.certificateNumber ? <span className="ml-2 text-xs text-muted-foreground">Cert. {t.certificateNumber}</span> : null}
                    </td>
                    <td className="p-2 text-right font-mono">{t.pumpLitres} / {t.measuredLitres} L</td>
                    <td className="p-2 text-right font-mono">{pct(t.deviationPct)}</td>
                    <td className="p-2">
                      {t.withinTolerance ? "Pass" : <a href={t.ticketId ? `/admin/station/tickets/${t.ticketId}` : "#"} className="font-medium text-red-700 underline-offset-2 hover:underline dark:text-red-400">Fail</a>}
                    </td>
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
