"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarCheck, CircleAlert, CircleCheck, CircleDot, Clock, Lock, RotateCcw, Undo2 } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DayTenders } from "./day-tenders";
import { DayPayments } from "./day-payments";
import { DayTankSheet } from "./day-tank-sheet";

/** STN-001: open, close, submit, review and approve the station's days. */

type Status = "OPEN" | "CLOSING" | "SUBMITTED" | "UNDER_REVIEW" | "RETURNED" | "APPROVED" | "REOPENED" | "LOCKED";
type Action = "start_close" | "cancel_close" | "submit" | "start_review" | "approve" | "return" | "reopen" | "lock";
type Day = { id: string; businessDate: string; status: Status; version: number; note: string | null; actions: Action[] };
type Summary = {
  tanks: Array<{ tankId: string; name: string; product: string; litresSold: number; closingLitres: number | null; endOfDayClosed: boolean; needsClosing: boolean; meterLitres?: number; dipMinusMeter?: number }>;
  meters?: { litres: number; openShifts: Array<{ nozzle: string; pump: string }> };
  tenders?: { total: number; shortOver: number };
  sales: { count: number; litres: number; amount: number };
  payments: { pos: number; transfer: number; credit: number; pending: number; rejected: number };
  pendingSales: number;
  expectedCash: number;
};
type Detail = Day & {
  shortExplanation?: string | null;
  exceptions?: Array<{ id: string; category: string; title: string; description: string; status: string; remark: string | null }>; summary: Summary | null; summaryIsLive: boolean; history: Array<{ action: string; to: string; reason: string | null; at: string; by: string }> };

const STATUS: Record<Status, { label: string; Icon: typeof CircleDot; tone: string }> = {
  OPEN: { label: "Open", Icon: CircleDot, tone: "text-sky-600 dark:text-sky-400" },
  CLOSING: { label: "Closing", Icon: Clock, tone: "text-amber-600 dark:text-amber-400" },
  SUBMITTED: { label: "Submitted", Icon: CalendarCheck, tone: "text-indigo-600 dark:text-indigo-400" },
  UNDER_REVIEW: { label: "Under review", Icon: CalendarCheck, tone: "text-indigo-600 dark:text-indigo-400" },
  RETURNED: { label: "Returned for fixes", Icon: CircleAlert, tone: "text-red-600 dark:text-red-400" },
  APPROVED: { label: "Approved", Icon: CircleCheck, tone: "text-emerald-600 dark:text-emerald-400" },
  REOPENED: { label: "Reopened", Icon: RotateCcw, tone: "text-amber-600 dark:text-amber-400" },
  LOCKED: { label: "Locked", Icon: Lock, tone: "text-muted-foreground" },
};
const ACTION: Record<Action, { label: string; variant: "default" | "outline" | "ghost"; needsReason?: boolean }> = {
  start_close: { label: "Start closing", variant: "default" },
  cancel_close: { label: "Cancel closing", variant: "ghost" },
  submit: { label: "Submit day", variant: "default" },
  start_review: { label: "Start review", variant: "outline" },
  approve: { label: "Approve", variant: "default" },
  return: { label: "Return for fixes", variant: "outline", needsReason: true },
  reopen: { label: "Reopen", variant: "outline", needsReason: true },
  lock: { label: "Lock now", variant: "ghost" },
};

const naira = (n: number) => `₦${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const litres = (n: number) => `${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`;
const dateLabel = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-NG", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric" });

function StatusLabel({ status }: { status: Status }) {
  const s = STATUS[status];
  return (
    <span className="inline-flex items-center gap-1 text-sm">
      <s.Icon className={`size-4 ${s.tone}`} aria-hidden />
      {s.label}
    </span>
  );
}

export function StationDays({
  stationId,
  canOperate,
  canReview = false,
  isOwner = false,
  initialDayId,
  hideList = false,
}: {
  stationId: string;
  canOperate: boolean;
  /** STN-006: may verify payments (shifts:write). */
  canReview?: boolean;
  isOwner?: boolean;
  /** STN-006: open this day first (from the review board). */
  initialDayId?: string;
  hideList?: boolean;
}) {
  const [days, setDays] = useState<Day[] | null>(null);
  const [selected, setSelected] = useState<string | null>(initialDayId ?? null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [reasonFor, setReasonFor] = useState<Action | null>(null);
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const base = `/api/tenant/stations/${stationId}/days`;

  const loadDays = useCallback(async () => {
    const res = await apiGet<Day[]>(base);
    if (res.error) return setError(res.error.message);
    setDays(res.data ?? []);
    return res.data ?? [];
  }, [base]);

  const loadDetail = useCallback(async (id: string) => {
    const res = await apiGet<Detail>(`${base}/${id}`);
    if (res.error) setError(res.error.message);
    else setDetail(res.data);
  }, [base]);

  useEffect(() => {
    let live = true;
    void apiGet<Day[]>(base).then((res) => {
      if (!live) return;
      if (res.error) return setError(res.error.message);
      const list = res.data ?? [];
      setDays(list);
      if (list[0]) setSelected((cur) => cur ?? list[0].id);
    });
    return () => {
      live = false;
    };
  }, [base]);

  useEffect(() => {
    if (!selected) return;
    let live = true;
    void apiGet<Detail>(`${base}/${selected}`).then((res) => {
      if (!live) return;
      if (res.error) setError(res.error.message);
      else setDetail(res.data);
    });
    return () => {
      live = false;
    };
  }, [base, selected]);

  async function openToday() {
    setPending(true);
    setError(null);
    const res = await apiPost<Day>(base, {});
    setPending(false);
    if (res.error) return setError(res.error.message);
    await loadDays();
    if (res.data) setSelected(res.data.id);
  }

  async function act(action: Action) {
    if (!detail) return;
    if (ACTION[action].needsReason && reasonFor !== action) {
      setReasonFor(action);
      setReason("");
      return;
    }
    setPending(true);
    setError(null);
    const withReason = ACTION[action].needsReason || reasonFor === action;
    const res = await apiPost<Day>(`${base}/${detail.id}/actions`, { action, version: detail.version, reason: withReason ? reason : undefined });
    setPending(false);
    if (res.error) {
      if (res.error.code === "explanation_required") {
        setReasonFor(action);
        setReason("");
      }
      return setError(res.error.message);
    }
    setReasonFor(null);
    await Promise.all([loadDays(), loadDetail(detail.id)]);
  }

  const s = detail?.summary;
  const showMeters = !!s?.meters && (s.meters.litres > 0 || s.meters.openShifts.length > 0);
  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle className="text-base">Station days</CardTitle>
          <CardDescription>Open the day, close it with end-of-day dips, then submit it for review. Submitted days can&apos;t be edited until returned or reopened.</CardDescription>
        </div>
        {canOperate ? (
          <Button size="sm" onClick={() => void openToday()} disabled={pending}>
            Open today
          </Button>
        ) : null}
      </CardHeader>
      <CardContent className={hideList ? "flex flex-col gap-6" : "grid gap-6 lg:grid-cols-[16rem_1fr]"}>
        <nav aria-label="Station days" className={hideList ? "hidden" : "flex flex-col gap-1"}>
          {days === null ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : days.length === 0 ? (
            <p className="text-sm text-muted-foreground">No days opened yet.</p>
          ) : (
            days.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setSelected(d.id)}
                aria-current={selected === d.id ? "true" : undefined}
                className={`flex flex-col items-start rounded-md px-3 py-2 text-left hover:bg-muted ${selected === d.id ? "bg-muted" : ""}`}
              >
                <span className="text-sm font-medium">{dateLabel(d.businessDate)}</span>
                <StatusLabel status={d.status} />
              </button>
            ))
          )}
        </nav>

        <section aria-live="polite" className="flex min-w-0 flex-col gap-5">
          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          {!detail ? null : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-semibold">{dateLabel(detail.businessDate)}</h3>
                  <StatusLabel status={detail.status} />
                  {detail.note && (detail.status === "RETURNED" || detail.status === "REOPENED") ? (
                    <p className="mt-1 text-sm text-muted-foreground">Reason: {detail.note}</p>
                  ) : null}
                </div>
                <div className="flex flex-wrap gap-2">
                  {detail.actions.map((a) => (
                    <Button key={a} size="sm" variant={ACTION[a].variant} disabled={pending} onClick={() => void act(a)}>
                      {a === "return" ? <Undo2 className="size-4" aria-hidden /> : null}
                      {ACTION[a].label}
                    </Button>
                  ))}
                </div>
              </div>

              {reasonFor ? (
                <div className="flex flex-wrap items-end gap-2 rounded-md border border-border p-3">
                  <div className="flex min-w-64 flex-1 flex-col gap-1">
                    <Label htmlFor="day-reason" className="text-xs">{reasonFor === "submit" ? "Explain the short or over" : `Reason (${ACTION[reasonFor].label.toLowerCase()})`}</Label>
                    <Input id="day-reason" autoFocus value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
                  </div>
                  <Button size="sm" disabled={pending || !reason.trim()} onClick={() => void act(reasonFor)}>Confirm</Button>
                  <Button size="sm" variant="ghost" onClick={() => setReasonFor(null)}>Cancel</Button>
                </div>
              ) : null}

              {s ? (
                <>
                  <p className="text-xs text-muted-foreground">{detail.summaryIsLive ? "Totals so far, updated as records come in." : "Totals as submitted."}</p>
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {[
                      ["Litres sold", litres(s.sales.litres)],
                      ["Sales value", naira(s.sales.amount)],
                      ["POS + transfer", naira(s.payments.pos + s.payments.transfer)],
                      ["Expected cash", naira(s.expectedCash)],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-md border border-border p-3">
                        <dt className="text-xs text-muted-foreground">{k}</dt>
                        <dd className="font-mono text-sm font-semibold">{v}</dd>
                      </div>
                    ))}
                  </dl>
                  {s.pendingSales + s.payments.pending > 0 ? (
                    <p className="inline-flex items-center gap-1 text-sm">
                      <Clock className="size-4 text-amber-500" aria-hidden />
                      {s.pendingSales + s.payments.pending} sale or payment record{s.pendingSales + s.payments.pending === 1 ? "" : "s"} still to verify before approval.
                    </p>
                  ) : null}
                  {s.meters && s.meters.openShifts.length ? (
                    <p className="inline-flex items-center gap-1 text-sm">
                      <Clock className="size-4 text-amber-500" aria-hidden />
                      Meter readings still open: {s.meters.openShifts.map((o) => `${o.pump} ${o.nozzle}`).join(", ")}.
                    </p>
                  ) : null}
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-muted-foreground">
                          <th className="pb-2 font-medium">Tank</th>
                          <th className="pb-2 font-medium">Sold (dip)</th>
                          {showMeters ? <th className="pb-2 font-medium">Meter</th> : null}
                          {showMeters ? <th className="pb-2 font-medium">Dip − meter</th> : null}
                          <th className="pb-2 font-medium">Last dip</th>
                          <th className="pb-2 font-medium">End of day</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {s.tanks.map((t) => (
                          <tr key={t.tankId}>
                            <td className="py-2 pr-3">{t.name} <span className="text-xs text-muted-foreground">{t.product}</span></td>
                            <td className="py-2 pr-3 font-mono">{litres(t.litresSold)}</td>
                            {showMeters ? <td className="py-2 pr-3 font-mono">{litres(t.meterLitres ?? 0)}</td> : null}
                            {showMeters ? <td className="py-2 pr-3 font-mono">{litres(t.dipMinusMeter ?? 0)}</td> : null}
                            <td className="py-2 pr-3 font-mono">{t.closingLitres === null ? "—" : litres(t.closingLitres)}</td>
                            <td className="py-2">
                              {t.endOfDayClosed ? (
                                <span className="inline-flex items-center gap-1"><CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />Closed</span>
                              ) : t.needsClosing ? (
                                <span className="inline-flex items-center gap-1"><CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />Needs closing dip</span>
                              ) : (
                                <span className="text-muted-foreground">Not used</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}

              <DayTankSheet base={base} dayId={detail.id} refreshKey={detail.version} />

              {s ? (
                <DayTenders
                  base={base}
                  dayId={detail.id}
                  editable={canOperate && ["OPEN", "CLOSING", "RETURNED", "REOPENED"].includes(detail.status)}
                  salesValue={s.sales.amount}
                  recorded={{ pos: s.payments.pos, transfer: s.payments.transfer }}
                  onChange={() => void loadDetail(detail.id)}
                />
              ) : null}
              <DayPayments base={base} dayId={detail.id} canReview={canReview} isOwner={isOwner} onChange={() => void loadDetail(detail.id)} />
              {detail.shortExplanation ? <p className="text-sm text-muted-foreground">Short/over explanation: {detail.shortExplanation}</p> : null}

              {detail.exceptions?.length ? (
                <section className="flex flex-col gap-2" aria-label="Exceptions raised">
                  <h4 className="font-medium">Exceptions</h4>
                  <ul className="flex flex-col gap-2">
                    {detail.exceptions.map((x) => (
                      <li key={x.id} className="rounded-md border border-border p-3 text-sm">
                        <p className="flex items-center gap-1 font-medium">
                          {x.status === "OPEN" || x.status === "PENDING_APPROVAL" ? (
                            <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />
                          ) : (
                            <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-hidden />
                          )}
                          {x.title}
                          <span className="ml-auto text-xs font-normal text-muted-foreground">{x.status.replace(/_/g, " ").toLowerCase()}</span>
                        </p>
                        <p className="mt-1 text-muted-foreground">{x.description}</p>
                        {x.remark ? <p className="mt-1 text-xs text-muted-foreground">{x.remark}</p> : null}
                      </li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">Exceptions are followed up under Tickets; they don&apos;t stop approval.</p>
                </section>
              ) : null}

              {detail.history.length ? (
                <details className="text-sm">
                  <summary className="cursor-pointer text-muted-foreground">History ({detail.history.length})</summary>
                  <ol className="mt-2 flex flex-col gap-1">
                    {detail.history.map((h, i) => (
                      <li key={i}>
                        <span className="font-medium">{ACTION[h.action as Action]?.label ?? "Opened"}</span>
                        <span className="text-muted-foreground"> by {h.by}, {new Date(h.at).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}</span>
                        {h.reason ? <span className="text-muted-foreground">: {h.reason}</span> : null}
                      </li>
                    ))}
                  </ol>
                </details>
              ) : null}
            </>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
