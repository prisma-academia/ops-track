"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { apiGet, apiPost } from "@/lib/client/api";
import { formatNaira } from "@/lib/billing/money";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

/**
 * BIL-015: Billing → Settlements. Each Yusr settlement statement with its
 * fees and net, reconciled line by line against our payments; statements that
 * did not reconcile are marked reviewed with a note.
 */

const naira = (k: string | null | undefined) => (k === null || k === undefined ? "—" : formatNaira(BigInt(k)));
const selectCls = "h-9 rounded-md border bg-background px-2 text-sm";

type Settlement = {
  id: string;
  providerSettlementId: string;
  mode: string;
  status: "MATCHED" | "NEEDS_REVIEW" | "REVIEWED";
  grossKobo: string;
  feeKobo: string;
  netKobo: string;
  expectedGrossKobo: string;
  lineCount: number;
  matchedCount: number;
  problemCount: number;
  problems: string[];
  settledAt: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  receivedAt: string;
};
type Line = {
  id: string;
  providerTxnId: string | null;
  reference: string | null;
  amountKobo: string;
  feeKobo: string;
  netKobo: string;
  result: string;
  note: string | null;
  tenant: { id: string; name: string } | null;
  invoice: { id: string; number: string | null } | null;
};
type Detail = Settlement & { lines: Line[] };

const STATUS_LABEL: Record<Settlement["status"], string> = { MATCHED: "reconciled", NEEDS_REVIEW: "needs review", REVIEWED: "reviewed" };
const RESULT_LABEL: Record<string, string> = {
  MATCHED: "matched",
  UNKNOWN: "not ours",
  AMOUNT_MISMATCH: "amount differs",
  REVERSED: "reversed by us",
  NET_MISMATCH: "net wrong",
};

function SettlementDetail({ id, canWrite, onChanged }: { id: string; canWrite: boolean; onChanged: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    apiGet<Detail>(`/api/platform/billing/settlements/${id}`).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setD(r.data);
    });
    return () => {
      alive = false;
    };
  }, [id]);

  async function review() {
    if (note.trim().length < 3) return toast.error("Say what you found or did (at least 3 characters).");
    setBusy(true);
    const r = await apiPost(`/api/platform/billing/settlements/${id}/review`, { note });
    setBusy(false);
    if (r.error) return toast.error(r.error.message);
    toast.success("Marked reviewed.");
    onChanged();
  }

  if (!d) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="space-y-3 rounded-md border bg-muted/30 p-3">
      {d.problems.length > 0 && (
        <ul className="list-disc pl-5 text-sm text-destructive">
          {d.problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <p className="text-sm text-muted-foreground">
        Our records for the matched lines: {naira(d.expectedGrossKobo)} received. Statement: {naira(d.grossKobo)} gross, {naira(d.feeKobo)} fees, {naira(d.netKobo)} paid out.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-muted-foreground">
            <tr>
              <th className="py-2 pr-3 font-medium">Reference</th>
              <th className="py-2 pr-3 font-medium">Workspace</th>
              <th className="py-2 pr-3 font-medium">Invoice</th>
              <th className="py-2 pr-3 text-right font-medium">Amount</th>
              <th className="py-2 pr-3 text-right font-medium">Fee</th>
              <th className="py-2 pr-3 text-right font-medium">Net</th>
              <th className="py-2 font-medium">Result</th>
            </tr>
          </thead>
          <tbody>
            {d.lines.map((l) => (
              <tr key={l.id} className="border-t align-top">
                <td className="py-2 pr-3 font-mono text-xs">{l.reference ?? l.providerTxnId ?? "—"}</td>
                <td className="py-2 pr-3">{l.tenant?.name ?? "—"}</td>
                <td className="py-2 pr-3 font-mono text-xs">{l.invoice ? (l.invoice.number ?? "draft") : l.tenant ? "credit top-up" : "—"}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{naira(l.amountKobo)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{naira(l.feeKobo)}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{naira(l.netKobo)}</td>
                <td className="py-2">
                  <Badge variant={l.result === "MATCHED" ? "secondary" : "destructive"}>{RESULT_LABEL[l.result] ?? l.result}</Badge>
                  {l.note ? <span className="block text-xs text-muted-foreground">{l.note}</span> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {d.status === "REVIEWED" && <p className="text-sm">Reviewed {d.reviewedAt ? new Date(d.reviewedAt).toLocaleString() : ""}: {d.reviewNote}</p>}
      {canWrite && d.status === "NEEDS_REVIEW" && (
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void review();
          }}
        >
          <Input aria-label="Review note" className="max-w-md" placeholder="What did you find or do? (audited)" value={note} onChange={(e) => setNote(e.target.value)} />
          <Button type="submit" variant="outline" disabled={busy}>
            Mark reviewed
          </Button>
        </form>
      )}
    </div>
  );
}

export function SettlementsCard({ canWrite }: { canWrite: boolean }) {
  const [status, setStatus] = useState("");
  const [rows, setRows] = useState<Settlement[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [next, setNext] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  const fetchPage = useCallback(
    async (cursor?: string) => {
      const p = new URLSearchParams();
      if (status) p.set("status", status);
      if (cursor) p.set("cursor", cursor);
      const r = await apiGet<{ settlements: Settlement[]; counts: Record<string, number>; nextCursor: string | null }>(`/api/platform/billing/settlements?${p}`);
      if (r.error) return void toast.error(r.error.message);
      setRows((prev) => (cursor ? [...(prev ?? []), ...(r.data?.settlements ?? [])] : (r.data?.settlements ?? [])));
      setCounts(r.data?.counts ?? {});
      setNext(r.data?.nextCursor ?? null);
    },
    [status],
  );

  useEffect(() => {
    let alive = true;
    const p = status ? `?status=${status}` : "";
    apiGet<{ settlements: Settlement[]; counts: Record<string, number>; nextCursor: string | null }>(`/api/platform/billing/settlements${p}`).then((r) => {
      if (!alive) return;
      if (r.error) return void toast.error(r.error.message);
      setRows(r.data?.settlements ?? []);
      setCounts(r.data?.counts ?? {});
      setNext(r.data?.nextCursor ?? null);
    });
    return () => {
      alive = false;
    };
  }, [status]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Settlements (Yusr)</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          Each payout Yusr made to the platform account, with its fees. Every line is checked against the payment we recorded; a statement that does not add up waits here for review.
          {counts.NEEDS_REVIEW ? ` ${counts.NEEDS_REVIEW} need review.` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Settlement status" className={selectCls} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            <option value="NEEDS_REVIEW">Needs review</option>
            <option value="MATCHED">Reconciled</option>
            <option value="REVIEWED">Reviewed</option>
          </select>
          {/* BIL-015: every line of the statements shown (status filter applies), for finance. */}
          <Button asChild size="sm" variant="outline">
            <a href={`/api/platform/billing/settlements/export${status ? `?status=${encodeURIComponent(status)}` : ""}`}>Export CSV</a>
          </Button>
        </div>
        {!rows ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No settlement statements yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Settled</th>
                  <th className="py-2 pr-3 font-medium">Statement</th>
                  <th className="py-2 pr-3 text-right font-medium">Gross</th>
                  <th className="py-2 pr-3 text-right font-medium">Fees</th>
                  <th className="py-2 pr-3 text-right font-medium">Net</th>
                  <th className="py-2 pr-3 text-right font-medium">Lines</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <Fragment key={s.id}>
                    <tr className="border-t align-top">
                      <td className="py-2 pr-3 whitespace-nowrap">{new Date(s.settledAt ?? s.receivedAt).toLocaleString()}</td>
                      <td className="py-2 pr-3 font-mono text-xs">
                        {s.providerSettlementId}
                        {s.mode !== "live" && <span className="ml-1 text-muted-foreground">({s.mode})</span>}
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(s.grossKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(s.feeKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{naira(s.netKobo)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {s.matchedCount}/{s.lineCount}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge variant={s.status === "NEEDS_REVIEW" ? "destructive" : s.status === "MATCHED" ? "secondary" : "outline"}>{STATUS_LABEL[s.status]}</Badge>
                      </td>
                      <td className="py-2 text-right">
                        <Button size="sm" variant="ghost" aria-expanded={open === s.id} onClick={() => setOpen(open === s.id ? null : s.id)}>
                          {open === s.id ? "Hide" : "Lines"}
                        </Button>
                      </td>
                    </tr>
                    {open === s.id && (
                      <tr>
                        <td colSpan={8} className="pb-3">
                          <SettlementDetail
                            id={s.id}
                            canWrite={canWrite}
                            onChanged={() => {
                              setOpen(null);
                              void fetchPage();
                            }}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {next && (
          <Button variant="ghost" size="sm" onClick={() => fetchPage(next)}>
            Load more
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
