"use client";

import { useCallback, useEffect, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/**
 * STN-010 (W1): the dual-run report. Per station and product, dip litres
 * against meter litres on approved days, and whether the next measurement
 * mode is open. The owner moves the business, or one station, one step at a
 * time; a step the evidence doesn't support needs a written override.
 */

type Mode = "DIP" | "HYBRID" | "METER";
type ProductRun = { product: string; daysCompared: number; dipLitres: number; meterLitres: number; gapPct: number | null; daysOver: number; limitPct: number; ready: boolean; why: string | null };
type StationRun = { stationId: string; name: string; products: ProductRun[]; ready: boolean; mode: Mode; ownMode: Mode | null; next: Mode | null };
type Report = { mode: Mode; next: Mode | null; windowDays: number; ready: boolean; stations: StationRun[]; canChange: boolean };
type Change = { stationId: string | null; name: string; from: Mode; to: Mode | "DEFAULT"; ready: boolean };

const MODE: Record<Mode, string> = { DIP: "Dip", HYBRID: "Dip and meter", METER: "Meter" };
const L = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 0 })} L`;
const ORDER: Mode[] = ["DIP", "HYBRID", "METER"];
const isForward = (from: Mode, to: Mode) => ORDER.indexOf(to) > ORDER.indexOf(from);

export function MeasurementModeBoard() {
  const [days, setDays] = useState("28");
  const [report, setReport] = useState<Report | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [change, setChange] = useState<Change | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (window: string) => {
    const res = await apiGet<Report>(`/api/tenant/policy/measurement-mode?days=${window}`);
    if (res.error) setError(res.error.message);
    else {
      setError(null);
      setReport(res.data);
    }
  }, []);

  useEffect(() => {
    let live = true;
    void apiGet<Report>(`/api/tenant/policy/measurement-mode?days=${days}`).then((res) => {
      if (!live) return;
      if (res.error) setError(res.error.message);
      else setReport(res.data);
    });
    return () => {
      live = false;
    };
  }, [days]);

  async function save() {
    if (!change) return;
    setSaving(true);
    setError(null);
    const res = await apiPost<{ changed: boolean; overridden?: boolean; mode: Mode }>("/api/tenant/policy/measurement-mode", {
      mode: change.to,
      ...(change.stationId ? { stationId: change.stationId } : {}),
      ...(reason.trim() ? { overrideReason: reason.trim() } : {}),
    });
    setSaving(false);
    if (res.error) return setError(res.error.message);
    setNotice(`${change.name} now measures by ${MODE[res.data!.mode].toLowerCase()}${res.data?.overridden ? " (owner override recorded)" : ""}.`);
    setChange(null);
    setReason("");
    await load(days);
  }

  const needsReason = change ? !change.ready && change.to !== "DEFAULT" && isForward(change.from, change.to) : false;

  return (
    <div className="flex flex-col gap-6">
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <CardTitle>Business setting: {report ? MODE[report.mode] : "…"}</CardTitle>
            <CardDescription>
              Dip: sales come from dips. Dip and meter: both are recorded and compared. Meter: pump totalisers drive sales and dips check them.
              Moving forward needs, for every product a station sells, at least 14 approved days with meter readings, no more than 1 in 10 of them beyond the product&apos;s stock tolerance, and the period&apos;s total gap within it.
            </CardDescription>
          </div>
          <div className="flex shrink-0 items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="mm-days" className="text-xs">Window</Label>
              <Select value={days} onValueChange={setDays}>
                <SelectTrigger id="mm-days" className="w-32"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["14", "28", "60", "90"].map((d) => <SelectItem key={d} value={d}>Last {d} days</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {report?.canChange && report.next ? (
              <Button size="sm" onClick={() => { setNotice(null); setChange({ stationId: null, name: "The business", from: report.mode, to: report.next!, ready: report.ready }); }}>
                Move to {MODE[report.next].toLowerCase()}
              </Button>
            ) : null}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {report ? (
            <p className="inline-flex items-center gap-1 text-sm">
              {report.ready ? <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden /> : <CircleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />}
              {report.next
                ? report.ready ? `The evidence supports moving the stations on the business setting to ${MODE[report.next].toLowerCase()}.` : `Not ready for ${MODE[report.next].toLowerCase()} yet; see the gaps below.`
                : "Meter is the last step."}
            </p>
          ) : null}
          {notice ? <p className="text-sm text-emerald-700 dark:text-emerald-400" role="status">{notice}</p> : null}
          {error ? <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p> : null}
        </CardContent>
      </Card>

      {change ? (
        <Card>
          <CardHeader>
            <CardTitle>{change.to === "DEFAULT" ? `Put ${change.name} back on the business setting` : `Move ${change.name} from ${MODE[change.from].toLowerCase()} to ${MODE[change.to].toLowerCase()}`}</CardTitle>
            <CardDescription>
              {needsReason
                ? "Dips and meters don't agree well enough yet. As the owner you can go ahead; write why. It is kept on the policy history and the audit log."
                : "This is saved as a new policy version and applies from now; past days keep the mode they were run in."}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {needsReason ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="mm-reason" className="text-xs">Why go ahead now</Label>
                <Textarea id="mm-reason" rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              </div>
            ) : null}
            <div className="flex gap-2">
              <Button size="sm" disabled={saving || (needsReason && reason.trim().length < 10)} onClick={() => void save()}>{saving ? "Saving…" : "Confirm"}</Button>
              <Button size="sm" variant="ghost" onClick={() => { setChange(null); setReason(""); }}>Cancel</Button>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {report?.stations.map((s) => (
        <Card key={s.stationId}>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <CardTitle className="text-base">{s.name}</CardTitle>
              <CardDescription>
                Measures by {MODE[s.mode].toLowerCase()}
                {s.ownMode ? " (its own setting)" : " (business setting)"}
                {s.products.length === 0 ? " · no approved days with sales in the window" : s.ready ? " · ready for the next step" : ""}
              </CardDescription>
            </div>
            {report.canChange ? (
              <div className="flex shrink-0 flex-wrap gap-2">
                {s.next ? (
                  <Button size="sm" variant="outline" onClick={() => { setNotice(null); setChange({ stationId: s.stationId, name: s.name, from: s.mode, to: s.next!, ready: s.ready }); }}>
                    Move this station to {MODE[s.next].toLowerCase()}
                  </Button>
                ) : null}
                {s.ownMode ? (
                  <Button size="sm" variant="ghost" onClick={() => { setNotice(null); setChange({ stationId: s.stationId, name: s.name, from: s.mode, to: "DEFAULT", ready: s.ready }); }}>
                    Use the business setting
                  </Button>
                ) : null}
              </div>
            ) : null}
          </CardHeader>
          {s.products.length ? (
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-muted-foreground">
                      <th className="pb-2 font-medium">Product</th>
                      <th className="pb-2 font-medium">Days compared</th>
                      <th className="pb-2 font-medium">Dip</th>
                      <th className="pb-2 font-medium">Meter</th>
                      <th className="pb-2 font-medium">Gap</th>
                      <th className="pb-2 font-medium">Days beyond tolerance</th>
                      <th className="pb-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {s.products.map((p) => (
                      <tr key={p.product}>
                        <td className="py-2 pr-3 font-medium">{p.product}</td>
                        <td className="py-2 pr-3 font-mono">{p.daysCompared}</td>
                        <td className="py-2 pr-3 font-mono">{L(p.dipLitres)}</td>
                        <td className="py-2 pr-3 font-mono">{L(p.meterLitres)}</td>
                        <td className="py-2 pr-3 font-mono">{p.gapPct === null ? "—" : `${p.gapPct}%`} <span className="text-xs text-muted-foreground">(±{p.limitPct}%)</span></td>
                        <td className="py-2 pr-3 font-mono">{p.daysOver}</td>
                        <td className="py-2">
                          {p.ready ? (
                            <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Ready</span>
                          ) : (
                            <span className="inline-flex items-center gap-1"><CircleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />{p.why}</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          ) : null}
        </Card>
      ))}
    </div>
  );
}
