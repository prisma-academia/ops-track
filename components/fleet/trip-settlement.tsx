"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { apiPatch, apiPost } from "@/lib/client/api";

type Line = { kind: string; label: string; amount: number; litres?: number; basis?: string };
export type SettlementView = {
  id: string;
  status: "COMPUTED" | "APPROVED" | "DISPUTED";
  feeGross: number;
  deductionsTotal: number;
  feeNet: number;
  lines: { gross: Line[]; deductions: Line[] };
  computedAt: string;
  approvedAt: string | null;
  disputeReason: string | null;
  paid: number;
};

const naira = (n: number) => `${n < 0 ? "−" : ""}₦${Math.abs(n).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
const STATUS = { COMPUTED: "Awaiting approval", APPROVED: "Approved", DISPUTED: "Disputed" } as const;

/** FLT-005: the trip's settlement: gross legs, itemised deductions, net, and what has been paid. */
export function TripSettlement({ transportId, finished, settlement }: { transportId: string; finished: boolean; settlement: SettlementView | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [disputing, setDisputing] = useState(false);
  const [reason, setReason] = useState("");

  const run = async (fn: () => Promise<{ error?: { message: string } | null }>, done: string) => {
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (res.error) return void toast.error(res.error.message);
    toast.success(done);
    setDisputing(false);
    setReason("");
    router.refresh();
  };
  const prepare = () => run(() => apiPost(`/api/tenant/fleet/transports/${transportId}/settlement`, {}), "Settlement computed.");

  if (!finished && !settlement) return null;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          Settlement {settlement && <Badge variant={settlement.status === "APPROVED" ? "default" : "outline"}>{STATUS[settlement.status]}</Badge>}
        </CardTitle>
        {settlement?.status !== "APPROVED" && finished && (
          <Button size="sm" variant="outline" disabled={busy} onClick={prepare}>
            {settlement ? "Recompute" : "Prepare settlement"}
          </Button>
        )}
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!settlement ? (
          <p className="text-muted-foreground">Prepare the settlement to fix the transporter&apos;s fee, deductions and net for this trip.</p>
        ) : (
          <>
            <table className="w-full">
              <tbody>
                {settlement.lines.gross.map((l, i) => (
                  <tr key={`g${i}`}>
                    <td className="py-0.5">{l.label}{l.basis ? <span className="text-muted-foreground"> · {l.basis}</span> : null}</td>
                    <td className="py-0.5 text-right tabular-nums">{naira(l.amount)}</td>
                  </tr>
                ))}
                <tr className="border-t font-medium">
                  <td className="py-1">Gross fee</td>
                  <td className="py-1 text-right tabular-nums">{naira(settlement.feeGross)}</td>
                </tr>
                {settlement.lines.deductions.map((l, i) => (
                  <tr key={`d${i}`}>
                    <td className="py-0.5">
                      Less: {l.label}
                      {l.litres ? <span className="text-muted-foreground"> · {l.litres.toLocaleString("en-NG")} L</span> : null}
                      {l.basis ? <span className="text-muted-foreground"> at {l.basis}</span> : null}
                    </td>
                    <td className="py-0.5 text-right tabular-nums">{naira(-l.amount)}</td>
                  </tr>
                ))}
                <tr className="border-t font-semibold">
                  <td className="py-1">{settlement.feeNet < 0 ? "Transporter owes" : "Net payable"}</td>
                  <td className="py-1 text-right tabular-nums">{naira(Math.abs(settlement.feeNet))}</td>
                </tr>
                <tr className="text-muted-foreground">
                  <td className="py-0.5">Paid on this trip</td>
                  <td className="py-0.5 text-right tabular-nums">{naira(settlement.paid)}</td>
                </tr>
              </tbody>
            </table>
            {settlement.disputeReason && settlement.status === "DISPUTED" && <p className="text-muted-foreground">Disputed: {settlement.disputeReason}</p>}
            {settlement.status === "COMPUTED" && !disputing && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={busy} onClick={() => run(() => apiPatch(`/api/tenant/fleet/settlements/${settlement.id}`, { action: "approve" }), "Settlement approved.")}>
                  Approve
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setDisputing(true)}>Record a dispute</Button>
                <span className="self-center text-xs text-muted-foreground">Approval must come from someone other than who prepared it.</span>
              </div>
            )}
            {disputing && (
              <div className="space-y-2">
                <Textarea rows={2} placeholder="What the transporter disputes" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Dispute reason" />
                <div className="flex gap-2">
                  <Button size="sm" disabled={busy || reason.trim().length < 3} onClick={() => run(() => apiPatch(`/api/tenant/fleet/settlements/${settlement.id}`, { action: "dispute", reason }), "Dispute recorded.")}>
                    Save dispute
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setDisputing(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
