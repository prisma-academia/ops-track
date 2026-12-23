"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, CircleAlert, Receipt, Wallet } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { apiGet } from "@/lib/client/api";
import { cn } from "@/lib/utils";
import { ledgerView, naira, type LedgerTone, type StationLedgerSummary } from "./station-details-model";

const TONES: Record<LedgerTone, { label: string; text: string; badge: string; Icon: typeof CheckCircle2 }> = {
  shortfall: {
    label: "Shortfall",
    text: "text-rose-600 dark:text-rose-400",
    badge: "text-rose-700 border-rose-200 bg-rose-50 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/60",
    Icon: CircleAlert,
  },
  surplus: {
    label: "Surplus",
    text: "text-emerald-600 dark:text-emerald-400",
    badge: "text-emerald-700 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60",
    Icon: CheckCircle2,
  },
  reconciled: {
    label: "Reconciled",
    text: "text-foreground",
    badge: "text-stone-600 border-stone-200 bg-stone-50 dark:bg-stone-900/40 dark:text-stone-300 dark:border-stone-700",
    Icon: CheckCircle2,
  },
};

const money = (value: number) => naira(Math.abs(value));

/**
 * Client island: expected, collected and the gap. Starts from the server's
 * figures and refreshes from the station API once mounted.
 */
export function StationLedgerFigures({
  stationId,
  initialLedger,
}: {
  stationId: string;
  initialLedger: StationLedgerSummary | null;
}) {
  const [ledger, setLedger] = useState(initialLedger);

  useEffect(() => {
    let cancelled = false;
    apiGet<{ ledgerSummary?: StationLedgerSummary }>(`/api/tenant/stations/${stationId}`).then((res) => {
      if (!cancelled && res.data?.ledgerSummary) setLedger(res.data.ledgerSummary);
    });
    return () => {
      cancelled = true;
    };
  }, [stationId]);

  const view = ledgerView(ledger);
  const tone = TONES[view.tone];
  const StatusIcon = tone.Icon;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Receipt size={16} />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Expected</p>
          <p className="font-mono font-semibold text-foreground">{money(view.expected)}</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <Wallet size={16} />
        </div>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">Collected</p>
          <p className="font-mono font-semibold text-foreground">{money(view.received)}</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <StatusIcon size={16} />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <p className="text-xs font-bold uppercase tracking-wider text-muted-foreground">{view.gapTitle}</p>
            <Badge variant="outline" className={cn("h-5 gap-1 px-1.5 text-xs font-semibold uppercase tracking-wide", tone.badge)}>
              {tone.label}
            </Badge>
          </div>
          <p className={cn("font-mono font-semibold", tone.text)}>{money(view.gapAmount)}</p>
        </div>
      </div>
    </div>
  );
}
