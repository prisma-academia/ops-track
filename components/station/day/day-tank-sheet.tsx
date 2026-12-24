"use client";

import { Fragment, useEffect, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { apiGet } from "@/lib/client/api";

/**
 * STN-002 (TankSession v2): the day's tank sheet. Per tank: opening,
 * receipts, closing, meter sales, book and variance, with every reading
 * behind them (cm, water, temperature, litres at 15 °C) one click away.
 */

type Reading = { id: string; kind: "OPENING" | "INTERIM" | "CLOSING" | "ROUTINE" | "DISCHARGE_BEFORE" | "DISCHARGE_AFTER"; waybillNumber?: string | null; liters: number; dipCm: number | null; waterCm: number | null; waterLiters: number | null; temperatureC: number | null; liters15: number | null; recordedAt: string };
type Line = {
  tankId: string;
  name: string;
  product: string;
  opening: number | null;
  openingCarried: boolean;
  receipts: number;
  transfers?: number;
  closing: number | null;
  closingFinal: boolean;
  closing15: number | null;
  dipSales: number | null;
  meterSales: number;
  book: number | null;
  variance: number | null;
  variancePct: number | null;
  tolerancePct: number;
  withinTolerance: boolean | null;
  readings: Reading[];
};
type Sheet = { businessDate: string; mode: "DIP" | "HYBRID" | "METER"; tanks: Line[] };

const L = (n: number | null) => (n === null ? "—" : `${n.toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`);
const KIND: Record<Reading["kind"], string> = { OPENING: "Opening", INTERIM: "Interim", CLOSING: "End of day", ROUTINE: "Routine", DISCHARGE_BEFORE: "Before discharge", DISCHARGE_AFTER: "After discharge" };
const isDischarge = (k: Reading["kind"]) => k === "DISCHARGE_BEFORE" || k === "DISCHARGE_AFTER";
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-NG", { hour: "2-digit", minute: "2-digit" });

export function DayTankSheet({ base, dayId, refreshKey }: { base: string; dayId: string; refreshKey?: number }) {
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void apiGet<Sheet>(`${base}/${dayId}/tank-sheet`).then((res) => {
      if (!live) return;
      if (res.error) setError(res.error.message);
      else setSheet(res.data);
    });
    return () => {
      live = false;
    };
  }, [base, dayId, refreshKey]);

  if (error) return <p className="text-sm text-red-600 dark:text-red-400" role="alert">Tank sheet: {error}</p>;
  if (!sheet) return null;
  const meters = sheet.tanks.some((t) => t.meterSales > 0);

  return (
    <section className="flex flex-col gap-2" aria-label="Tank sheet">
      <h4 className="font-medium">Tank sheet</h4>
      <p className="text-xs text-muted-foreground">
        Book = opening + receipts ± transfers − meter sales; variance = closing dip − book. Discharge dips are listed with the readings.
        {meters ? "" : " No meter readings yet for this day, so only dip sales are shown."}
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="pb-2 font-medium">Tank</th>
              <th className="pb-2 font-medium">Opening</th>
              <th className="pb-2 font-medium">Receipts</th>
              <th className="pb-2 font-medium">Closing</th>
              <th className="pb-2 font-medium">Sold (dip)</th>
              {meters ? <th className="pb-2 font-medium">Meter</th> : null}
              {meters ? <th className="pb-2 font-medium">Book</th> : null}
              {meters ? <th className="pb-2 font-medium">Variance</th> : null}
              <th className="pb-2 font-medium"><span className="sr-only">Readings</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {sheet.tanks.map((t) => (
              <Fragment key={t.tankId}>
                <tr>
                  <td className="py-2 pr-3">{t.name} <span className="text-xs text-muted-foreground">{t.product}</span></td>
                  <td className="py-2 pr-3 font-mono">
                    {L(t.opening)}
                    {t.openingCarried ? <span className="block text-xs font-sans text-muted-foreground">carried from last dip</span> : null}
                  </td>
                  <td className="py-2 pr-3 font-mono">
                    {t.receipts ? L(t.receipts) : "—"}
                    {t.transfers ? <span className="block text-xs font-sans text-muted-foreground">{t.transfers > 0 ? "+" : "−"}{L(Math.abs(t.transfers))} transfers</span> : null}
                  </td>
                  <td className="py-2 pr-3 font-mono">
                    {L(t.closing)}
                    {t.closing !== null && !t.closingFinal ? <span className="block text-xs font-sans text-amber-700 dark:text-amber-400">not the end-of-day dip</span> : null}
                    {t.closing15 !== null ? <span className="block text-xs font-sans text-muted-foreground">{L(t.closing15)} at 15 °C</span> : null}
                  </td>
                  <td className="py-2 pr-3 font-mono">{L(t.dipSales)}</td>
                  {meters ? <td className="py-2 pr-3 font-mono">{t.meterSales ? L(t.meterSales) : "—"}</td> : null}
                  {meters ? <td className="py-2 pr-3 font-mono">{L(t.book)}</td> : null}
                  {meters ? (
                    <td className="py-2 pr-3 font-mono">
                      {t.variance === null ? "—" : (
                        <span className="inline-flex items-center gap-1">
                          {t.withinTolerance === false ? <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-label="Beyond tolerance" /> : <CircleCheck className="size-4 text-emerald-600 dark:text-emerald-400" aria-label="Within tolerance" />}
                          {L(t.variance)}
                          {t.variancePct !== null ? <span className="text-xs text-muted-foreground">({t.variancePct}% / ±{t.tolerancePct}%)</span> : null}
                        </span>
                      )}
                    </td>
                  ) : null}
                  <td className="py-2 text-right">
                    {t.readings.length ? (
                      <button type="button" className="text-xs text-primary underline-offset-2 hover:underline" aria-expanded={open === t.tankId} onClick={() => setOpen(open === t.tankId ? null : t.tankId)}>
                        {t.readings.length} reading{t.readings.length === 1 ? "" : "s"}
                      </button>
                    ) : <span className="text-xs text-muted-foreground">No readings</span>}
                  </td>
                </tr>
                {open === t.tankId ? (
                  <tr>
                    <td colSpan={meters ? 9 : 6} className="bg-muted/40 px-3 py-2">
                      <ul className="flex flex-col gap-1 text-xs">
                        {t.readings.map((r) => (
                          <li key={r.id} className="flex flex-wrap gap-x-3">
                            <span className="w-14 text-muted-foreground">{time(r.recordedAt)}</span>
                            <span className="w-28 font-medium">{KIND[r.kind]}</span>
                            <span className="font-mono">{L(r.liters)}</span>
                            {isDischarge(r.kind) ? (
                              <span className="text-muted-foreground">{r.waybillNumber ? `waybill ${r.waybillNumber}` : "waybill receipt"}</span>
                            ) : r.dipCm !== null ? <span className="text-muted-foreground">dip {r.dipCm} cm</span> : <span className="text-muted-foreground">entered in litres</span>}
                            {r.waterCm ? <span className="text-muted-foreground">water {r.waterCm} cm ({L(r.waterLiters)})</span> : null}
                            {r.temperatureC !== null ? <span className="text-muted-foreground">{r.temperatureC} °C</span> : null}
                            {r.liters15 !== null ? <span className="text-muted-foreground">{L(r.liters15)} at 15 °C</span> : null}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
