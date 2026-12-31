"use client";

import React, { useState } from "react";
import Link from "next/link";
import Image from "next/image";
import { useRouter } from "next/navigation";
import {
  ChevronLeft,
  Calendar,
  Clock,
  Truck,
  Building2,
  CheckCircle2,
  TrendingDown,
  TrendingUp,
  ShieldCheck,
  Camera,
  Wallet,
} from "lucide-react";
import { motion } from "motion/react";
import { RevealGroup, RevealItem } from "@/components/motion/reveal";
import { CountUp } from "@/components/motion/count-up";
import { EvilPieChart } from "@/components/evilcharts/charts/recharts-pie-chart";
import { EvilComposedChart } from "@/components/evilcharts/charts/recharts-composed-chart";
import type { ChartConfig } from "@/components/evilcharts/ui/recharts-chart";

import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, formatHumanReadableDate } from "@/lib/utils";

import { ConfirmArrivalModal, LogDippingModal, type Allocation } from "./allocations-table-with-modal";
import {
  DischargeDippingsTable,
  type SerializedDipping,
  type CompatibleTank,
} from "./discharge-dippings-table";

export interface WaybillDetailsData {
  id: string;
  number: string;
  productType: string;
  litersLoaded: number;
  truckPlate: string;
  driverName: string;
  driverPhone: string | null;
  supplier: string | null;
  depot: string | null;
  transportCompany: string | null;
  pictures: string[];
  dispatchedAt: string;
  deliveryDatetime: string | null;
  recordedBy: {
    firstName: string | null;
    lastName: string | null;
  } | null;
  allocations: Allocation[];
  dippings: SerializedDipping[];
  isOneTime?: boolean;
  oneTimeTransporterName?: string | null;
  oneTimeTruckPlate?: string | null;
  oneTimeDriverName?: string | null;
}

interface WaybillDetailsManagerProps {
  waybill: WaybillDetailsData;
  compatibleTanks: CompatibleTank[];
  canEditDippings: boolean;
}

const PRODUCT_LABELS: Record<string, string> = {
  PMS: "Petrol (PMS)",
  AGO: "Diesel (AGO)",
  DPK: "Kerosene (DPK)",
  LPG: "Gas (LPG)",
};

function Field({
  label,
  value,
  mono,
  small,
}: {
  label: string;
  value: React.ReactNode;
  mono?: boolean;
  small?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          "truncate font-semibold text-foreground",
          small ? "text-xs" : "text-sm",
          mono && "font-mono tabular-nums",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

export function WaybillDetailsManager({
  waybill,
  compatibleTanks,
  canEditDippings,
}: WaybillDetailsManagerProps) {
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const router = useRouter();

  const isOneTime = Boolean(
    waybill.isOneTime ||
    waybill.oneTimeTruckPlate ||
    waybill.oneTimeDriverName ||
    waybill.oneTimeTransporterName
  );

  const cleanVal = (val?: string | null, placeholder?: string) => {
    if (!val) return null;
    const t = val.trim();
    if (!t || t === "—" || t === "-" || (placeholder && t.toLowerCase() === placeholder.toLowerCase())) {
      return null;
    }
    return t;
  };

  const displayTruckPlate = (
    isOneTime
      ? (cleanVal(waybill.oneTimeTruckPlate, "N/A") || cleanVal(waybill.truckPlate, "N/A"))
      : (cleanVal(waybill.truckPlate, "N/A") || cleanVal(waybill.oneTimeTruckPlate, "N/A"))
  ) || "—";

  const displayDriverName = (
    isOneTime
      ? (cleanVal(waybill.oneTimeDriverName, "Unknown Driver") || cleanVal(waybill.driverName, "Unknown Driver"))
      : (cleanVal(waybill.driverName, "Unknown Driver") || cleanVal(waybill.oneTimeDriverName, "Unknown Driver"))
  ) || "—";

  const displayTransportCompany = (
    isOneTime
      ? (cleanVal(waybill.oneTimeTransporterName, "N/A") || cleanVal(waybill.transportCompany, "N/A"))
      : (cleanVal(waybill.transportCompany, "N/A") || cleanVal(waybill.oneTimeTransporterName, "N/A"))
  ) || "—";

  const totalAllocated = waybill.allocations.reduce(
    (acc, a) => acc + Number(a.litersToDispense),
    0
  );
  const totalReceived = waybill.allocations.reduce(
    (acc, a) => acc + (a.litersReceived != null ? Number(a.litersReceived) : 0),
    0
  );
  const hasReceivedFigure = waybill.allocations.some((a) => a.litersReceived != null);
  const anyDelivered = waybill.allocations.some((a) =>
    ["DELIVERED", "COMPLETED"].includes(a.status)
  );
  const allDelivered =
    waybill.allocations.length > 0 &&
    waybill.allocations.every((a) => ["DELIVERED", "COMPLETED"].includes(a.status));

  const variance = anyDelivered ? totalReceived - totalAllocated : null;

  const totalDischarged = waybill.dippings.reduce((acc, dip) => {
    return acc + (dip.afterLiters != null ? Number(dip.afterLiters) - Number(dip.beforeLiters) : 0);
  }, 0);

  const assignedStationName =
    waybill.allocations.length > 0
      ? Array.from(new Set(waybill.allocations.map((a) => a.station?.name).filter(Boolean))).join(", ")
      : "No Station Assigned";

  const createdByName = waybill.recordedBy
    ? `${waybill.recordedBy.firstName ?? ""} ${waybill.recordedBy.lastName ?? ""}`.trim() || "—"
    : "—";

  const overall = allDelivered
    ? { label: "Delivered", dot: "bg-emerald-500", pill: "text-emerald-700 dark:text-emerald-400 bg-emerald-500/10" }
    : anyDelivered
    ? { label: "Partially delivered", dot: "bg-amber-500", pill: "text-amber-700 dark:text-amber-400 bg-amber-500/10" }
    : { label: "In transit", dot: "bg-sky-500", pill: "text-sky-700 dark:text-sky-400 bg-sky-500/10" };

  const varianceText =
    variance === null
      ? "text-muted-foreground"
      : variance < 0
      ? "text-rose-600 dark:text-rose-400"
      : variance > 0
      ? "text-amber-600 dark:text-amber-400"
      : "text-emerald-600 dark:text-emerald-400";

  const kpis = [
    {
      title: "Product",
      value: waybill.productType,
      hint: PRODUCT_LABELS[waybill.productType] || "Fuel product",
      full: `Product type: ${PRODUCT_LABELS[waybill.productType] || waybill.productType}`,
      text: "text-foreground",
    },
    {
      title: "Allocated",
      value: `${totalAllocated.toLocaleString()} L`,
      hint: `${waybill.allocations.length} station${waybill.allocations.length === 1 ? "" : "s"}`,
      full: `${waybill.allocations.length} station allocation${waybill.allocations.length === 1 ? "" : "s"} scheduled`,
      text: "text-foreground",
    },
    {
      title: "Received",
      value: hasReceivedFigure ? `${totalReceived.toLocaleString()} L` : "Pending",
      hint: totalDischarged > 0 ? `${totalDischarged.toLocaleString()} L discharged` : "Awaiting confirmation",
      full: hasReceivedFigure
        ? `Confirmed delivered: ${totalReceived.toLocaleString()} L · Physical discharge logged: ${totalDischarged.toLocaleString()} L`
        : totalDischarged > 0
        ? `Physical discharge logged: ${totalDischarged.toLocaleString()} L (Awaiting delivery confirmation)`
        : "Awaiting station delivery confirmation",
      text: hasReceivedFigure ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400",
    },
    {
      title: "Variance",
      value: variance !== null ? `${variance > 0 ? "+" : ""}${variance.toLocaleString()} L` : "—",
      hint: variance === null ? "Pending completion" : variance === 0 ? "Reconciled" : variance < 0 ? "Shortage" : "Excess",
      full:
        variance !== null
          ? `Variance against allocated volume: ${variance.toLocaleString()} L`
          : "Pending delivery completion",
      text: varianceText,
    },
  ];

  // ---- Charts ----
  const awaitingLiters = waybill.allocations
    .filter((a) => !["DELIVERED", "COMPLETED"].includes(a.status))
    .reduce((s, a) => s + Number(a.litersToDispense), 0);
  const shortageLiters = waybill.allocations
    .filter((a) => a.litersReceived != null)
    .reduce((s, a) => s + Math.max(0, Number(a.litersToDispense) - Number(a.litersReceived)), 0);
  const volumeSlices = [
    { key: "received", value: totalReceived },
    { key: "awaiting", value: awaitingLiters },
    { key: "shortage", value: shortageLiters },
  ].filter((s) => s.value > 0);
  const volumeConfig = {
    received: { label: "Received", colors: { light: ["#10b981"], dark: ["#34d399"] } },
    awaiting: { label: "Awaiting delivery", colors: { light: ["#0ea5e9"], dark: ["#38bdf8"] } },
    shortage: { label: "Shortage", colors: { light: ["#f43f5e"], dark: ["#fb7185"] } },
  } satisfies ChartConfig;
  const sliceTotal = volumeSlices.reduce((s, x) => s + x.value, 0);

  const dropChartData = waybill.allocations.map((a) => ({
    station: a.station.code || a.station.name,
    allocated: Number(a.litersToDispense),
    received: a.litersReceived != null ? Number(a.litersReceived) : 0,
    variance: a.litersReceived != null ? Number(a.litersReceived) - Number(a.litersToDispense) : 0,
  }));
  const dropChartConfig = {
    allocated: { label: "Allocated", colors: { light: ["#6366f1"], dark: ["#818cf8"] } },
    received: { label: "Received", colors: { light: ["#10b981"], dark: ["#34d399"] } },
    variance: { label: "Variance", colors: { light: ["#f59e0b"], dark: ["#fbbf24"] } },
  } satisfies ChartConfig;

  const allCompleted =
    waybill.allocations.length > 0 && waybill.allocations.every((a) => a.status === "COMPLETED");
  const progressIndex = allCompleted ? 2 : anyDelivered ? 1 : 0;
  const progressSteps = [
    { label: "Dispatched", sub: formatHumanReadableDate(waybill.dispatchedAt), icon: Calendar },
    {
      label: "Arrived",
      sub: anyDelivered ? `${waybill.allocations.filter((a) => ["DELIVERED", "COMPLETED"].includes(a.status)).length}/${waybill.allocations.length} stations` : "Awaiting arrival",
      icon: Truck,
    },
    { label: "Completed", sub: allCompleted ? "All drops closed" : "Awaiting discharge", icon: CheckCircle2 },
  ];

  return (
    <div className="w-full space-y-4 pb-10">
      {/* Header */}
      <RevealItem standalone>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="outline" size="icon" asChild className="size-9 rounded-full">
              <Link href="/admin/station/waybills" aria-label="Back to waybills">
                <ChevronLeft className="size-4" />
              </Link>
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-mono text-xl font-bold tracking-tight">{waybill.number}</h1>
                <Badge variant="secondary" className="font-mono text-[10px] uppercase">{waybill.productType}</Badge>
                <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-semibold", overall.pill)}>
                  <span className="relative flex size-1.5">
                    {!allDelivered && (
                      <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", overall.dot)} />
                    )}
                    <span className={cn("relative inline-flex size-1.5 rounded-full", overall.dot)} />
                  </span>
                  {overall.label}
                </span>
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted-foreground">
                <span className="flex items-center gap-1"><Calendar className="size-3" /> Dispatched {formatHumanReadableDate(waybill.dispatchedAt)}</span>
                {waybill.deliveryDatetime && (
                  <span className="flex items-center gap-1"><Clock className="size-3" /> Expected {formatHumanReadableDate(waybill.deliveryDatetime)}</span>
                )}
                <span>Recorded by {createdByName}</span>
              </p>
            </div>
          </div>
        </div>
      </RevealItem>

      <div className="grid gap-4 lg:grid-cols-3">
        {/* Left: route + KPIs + drops chart */}
        <RevealItem standalone delay={0.05} className="lg:col-span-2">
          <Card className="h-full gap-0 overflow-hidden border-border/60 p-0 shadow-xs">
            {/* Route */}
            <div className="flex items-center gap-3 px-5 py-4">
              <div className="min-w-0 max-w-[30%]">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Dispatched</p>
                <p className="truncate text-sm font-semibold">{formatHumanReadableDate(waybill.dispatchedAt)}</p>
              </div>
              <div className="relative h-6 flex-1">
                <div className={cn("absolute inset-x-0 top-1/2 border-t-2", allDelivered ? "border-emerald-500" : "border-dashed border-border")} />
                <span className="absolute left-0 top-1/2 size-2 -translate-y-1/2 rounded-full bg-foreground" />
                <span className={cn("absolute right-0 top-1/2 size-2 -translate-y-1/2 rounded-full", allDelivered ? "bg-emerald-500" : "bg-muted-foreground/50")} />
                <motion.div
                  className="absolute top-1/2 flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-foreground text-background"
                  initial={{ left: "0%" }}
                  animate={allDelivered ? { left: "100%" } : { left: ["6%", "94%"] }}
                  transition={
                    allDelivered
                      ? { duration: 1, ease: [0.22, 1, 0.36, 1] }
                      : { duration: 4, ease: "easeInOut", repeat: Infinity, repeatType: "reverse" }
                  }
                >
                  <Truck className="size-3" />
                </motion.div>
              </div>
              <div className="min-w-0 max-w-[30%] text-right">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  To{waybill.allocations.length > 1 ? ` (${waybill.allocations.length})` : ""}
                </p>
                <p className="truncate text-sm font-semibold" title={assignedStationName}>{assignedStationName}</p>
              </div>
            </div>

            {/* KPI strip */}
            <TooltipProvider delayDuration={200}>
              <RevealGroup className="grid grid-cols-2 border-t border-border/60 sm:grid-cols-4 sm:divide-x sm:divide-border/60">
                {kpis.map((item) => (
                  <RevealItem key={item.title} className="border-b border-border/60 sm:border-b-0">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <div className="cursor-default px-5 py-3.5 transition-colors hover:bg-muted/30">
                          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{item.title}</p>
                          <p className={cn("mt-1 font-mono text-lg font-bold tracking-tight tabular-nums", item.text)}>
                            <CountUp value={item.value} />
                          </p>
                          <p className="truncate text-[11px] text-muted-foreground">{item.hint}</p>
                        </div>
                      </TooltipTrigger>
                      <TooltipContent className="px-3 py-1.5 font-mono text-xs tracking-tight">{item.full}</TooltipContent>
                    </Tooltip>
                  </RevealItem>
                ))}
              </RevealGroup>
            </TooltipProvider>

            {/* Per-station chart */}
            {waybill.allocations.length > 1 && (
              <div className="border-t border-border/60 p-4">
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Allocated vs received by station
                </p>
                <EvilComposedChart
                  className="h-[220px] w-full"
                  xDataKey="station"
                  data={dropChartData}
                  config={dropChartConfig}
                  barGap={4}
                  curveType="monotone"
                >
                  <EvilComposedChart.Grid />
                  <EvilComposedChart.XAxis dataKey="station" />
                  <EvilComposedChart.YAxis tickFormatter={(v: number) => `${(v / 1000).toFixed(0)}k`} />
                  <EvilComposedChart.Legend isClickable />
                  <EvilComposedChart.Tooltip />
                  <EvilComposedChart.Bar dataKey="allocated" variant="gradient" isClickable />
                  <EvilComposedChart.Bar dataKey="received" variant="gradient" isClickable />
                  <EvilComposedChart.Line dataKey="variance" isClickable>
                    <EvilComposedChart.ActiveDot variant="colored-border" />
                    <EvilComposedChart.Dot variant="default" />
                  </EvilComposedChart.Line>
                </EvilComposedChart>
              </div>
            )}
          </Card>
        </RevealItem>

        {/* Right: volume donut */}
        <RevealItem standalone delay={0.1} className="h-full">
          <Card className="h-full gap-3 border-border/60 p-5 shadow-xs">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Volume breakdown</p>
            <div className="relative mx-auto aspect-square w-full max-w-[200px]">
              {volumeSlices.length > 0 ? (
                <EvilPieChart className="h-full w-full" data={volumeSlices} dataKey="value" nameKey="key" config={volumeConfig}>
                  <EvilPieChart.Tooltip />
                  <EvilPieChart.Pie innerRadius="68%" outerRadius="94%" cornerRadius={5} paddingAngle={3} isClickable />
                </EvilPieChart>
              ) : (
                <div className="absolute inset-3 rounded-full border-[14px] border-muted" />
              )}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-[10px] uppercase tracking-wider text-muted-foreground">Allocated</span>
                <span className="font-mono text-lg font-bold tabular-nums">{totalAllocated.toLocaleString()}</span>
                <span className="text-[10px] text-muted-foreground">litres</span>
              </div>
            </div>
            <ul className="space-y-1.5">
              {volumeSlices.map((s) => (
                <li key={s.key} className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-2 text-muted-foreground">
                    <span
                      className="size-2 rounded-full"
                      style={{ backgroundColor: volumeConfig[s.key as keyof typeof volumeConfig].colors.light[0] }}
                    />
                    {volumeConfig[s.key as keyof typeof volumeConfig].label}
                  </span>
                  <span className="font-mono font-semibold tabular-nums">
                    {s.value.toLocaleString()} L
                    <span className="ml-1.5 font-sans font-normal text-muted-foreground">
                      {sliceTotal > 0 ? ((s.value / sliceTotal) * 100).toFixed(0) : 0}%
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          </Card>
        </RevealItem>
      </div>

      {/* Fleet + overall progress */}
      <RevealItem standalone delay={0.15}>
        <Card className="gap-0 overflow-hidden border-border/60 p-0 shadow-xs">
          <div className="grid grid-cols-1 divide-y divide-border/60 md:grid-cols-2 md:divide-x md:divide-y-0">
            {/* Fleet */}
            <div className="p-5">
              <p className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                <Truck className="size-3.5" /> Fleet
              </p>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <span className="rounded-md border-2 border-slate-800 bg-amber-300 px-3 py-1 font-mono text-sm font-black tracking-[0.16em] text-slate-900 dark:border-slate-200">
                  {displayTruckPlate}
                </span>
                <dl className="grid flex-1 grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                  <Field label="Driver" value={displayDriverName} />
                  <div className="min-w-0">
                    <dt className="mb-0.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Phone</dt>
                    <dd className="truncate text-sm font-semibold">
                      {waybill.driverPhone ? (
                        <a href={`tel:${waybill.driverPhone}`} className="text-primary hover:underline">{waybill.driverPhone}</a>
                      ) : (
                        "—"
                      )}
                    </dd>
                  </div>
                  <Field label="Carrier" value={displayTransportCompany} />
                </dl>
              </div>
              {waybill.pictures && waybill.pictures.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3">
                  <span className="mr-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Manifest ({waybill.pictures.length})
                  </span>
                  {waybill.pictures.map((pic, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setSelectedImage(pic)}
                      className="relative size-11 overflow-hidden rounded-lg border border-border/60 transition-transform hover:scale-105"
                    >
                      <Image src={pic} alt={`Manifest ${idx + 1}`} fill className="object-cover" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Progress */}
            <div className="p-5">
              <div className="mb-4 flex items-center justify-between">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">Progress</p>
                <span className="text-[11px] font-semibold tabular-nums text-muted-foreground">
                  {Math.round((progressIndex / 2) * 100)}%
                </span>
              </div>
              <div className="relative mx-4 mb-9 mt-2">
                {/* track */}
                <div className="absolute inset-x-0 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-muted">
                  <motion.div
                    className="h-full rounded-full bg-emerald-500"
                    initial={{ width: 0 }}
                    animate={{ width: `${(progressIndex / 2) * 100}%` }}
                    transition={{ duration: 1, ease: [0.22, 1, 0.36, 1], delay: 0.2 }}
                  />
                </div>
                {/* nodes */}
                <div className="relative flex items-center justify-between">
                  {progressSteps.map((step, idx) => {
                    const reached = idx <= progressIndex;
                    const current = idx === Math.min(progressIndex + 1, 2) && !allCompleted;
                    return (
                      <div key={step.label} className="relative flex flex-col items-center">
                        <div className="relative flex size-9 items-center justify-center">
                          {current && (
                            <span
                              aria-hidden
                              className="absolute -inset-1.5 animate-spin rounded-full border-2 border-dotted border-sky-500 [animation-duration:4s]"
                            />
                          )}
                          <motion.span
                            initial={{ scale: 0.5, opacity: 0 }}
                            animate={{ scale: 1, opacity: 1 }}
                            transition={{ type: "spring", stiffness: 300, damping: 20, delay: 0.1 + idx * 0.15 }}
                            className={cn(
                              "flex size-9 items-center justify-center rounded-full border-2",
                              reached
                                ? "border-emerald-500 bg-emerald-500 text-white"
                                : current
                                ? "border-sky-500 bg-background text-sky-500"
                                : "border-border bg-background text-muted-foreground",
                            )}
                          >
                            {reached ? <CheckCircle2 className="size-4" /> : <step.icon className="size-4" />}
                          </motion.span>
                        </div>
                        <div className="absolute top-full mt-2 w-28 text-center">
                          <p className={cn("text-xs font-semibold", reached || current ? "text-foreground" : "text-muted-foreground")}>
                            {step.label}
                          </p>
                          <p className="truncate text-[10px] text-muted-foreground">{step.sub}</p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </Card>
      </RevealItem>

      {/* Delivery drops */}
      <RevealGroup className="space-y-4">
        {waybill.allocations.map((a, index) => {
          const expected = Number(a.litersToDispense);
          const received = a.litersReceived != null ? Number(a.litersReceived) : null;
          const allocationVariance = received !== null ? received - expected : null;
          const isDelivered = a.status === "DELIVERED" || a.status === "COMPLETED";
          const verifiedCount = [a.truckNumberVerified, a.driverVerified, a.waybillVerified].filter(Boolean).length;
          const receivedPct = received !== null && expected > 0 ? Math.min(100, (received / expected) * 100) : 0;
          const steps = [
            { key: "DISPATCHED", label: "Dispatched", state: "done" as const },
            { key: "IN_TRANSIT", label: "In transit", state: isDelivered ? ("done" as const) : ("active" as const) },
            { key: "DELIVERED", label: "Delivered", state: isDelivered ? ("done" as const) : ("todo" as const) },
          ];

          return (
            <RevealItem key={a.id}>
              <Card className="gap-0 overflow-hidden border-border/60 p-0 shadow-xs">
                {/* Header + inline timeline */}
                <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-border/60 px-5 py-3.5">
                  <div className="flex min-w-0 items-center gap-3">
                    <Building2 className="size-5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="truncate text-base font-semibold tracking-tight">{a.station.name}</h2>
                        {a.station.code && (
                          <Badge variant="outline" className="font-mono text-[10px] uppercase">{a.station.code}</Badge>
                        )}
                        {waybill.allocations.length > 1 && (
                          <span className="text-[11px] font-medium text-muted-foreground">
                            Drop {index + 1}/{waybill.allocations.length}
                          </span>
                        )}
                      </div>
                      {isDelivered && a.deliveredAt && (
                        <p className="text-[11px] text-muted-foreground">Arrived {formatHumanReadableDate(a.deliveredAt)}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {steps.map((step, idx) => (
                      <React.Fragment key={step.key}>
                        <span className="flex items-center gap-1.5">
                          <span
                            className={cn(
                              "relative flex size-4 items-center justify-center rounded-full",
                              step.state === "done" && "bg-emerald-500 text-white",
                              step.state === "active" && "bg-sky-500 text-white",
                              step.state === "todo" && "bg-muted",
                            )}
                          >
                            {step.state === "active" && <span className="absolute inset-0 animate-ping rounded-full bg-sky-500/50" />}
                            {step.state === "done" && <CheckCircle2 className="relative size-2.5" />}
                          </span>
                          <span className={cn("text-[11px] font-semibold", step.state === "todo" ? "text-muted-foreground" : "text-foreground")}>
                            {step.label}
                          </span>
                        </span>
                        {idx < steps.length - 1 && (
                          <span className="relative h-0.5 w-6 overflow-hidden rounded bg-muted sm:w-10">
                            <motion.span
                              className="absolute inset-y-0 left-0 bg-emerald-500"
                              initial={{ width: 0 }}
                              animate={{ width: steps[idx + 1].state === "todo" ? "0%" : steps[idx + 1].state === "active" ? "50%" : "100%" }}
                              transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1], delay: 0.2 + idx * 0.2 }}
                            />
                          </span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>

                {/* Body */}
                <div className="grid grid-cols-1 divide-y divide-border/60 lg:grid-cols-[1.1fr_1fr_1fr] lg:divide-x lg:divide-y-0">
                  {/* Volume */}
                  <div className="space-y-3 p-5">
                    <div className="flex items-baseline justify-between">
                      <span className="font-mono text-xl font-bold tabular-nums">
                        {received !== null ? received.toLocaleString() : "—"}
                        <span className="text-xs font-medium text-muted-foreground"> / {expected.toLocaleString()} L</span>
                      </span>
                      <span className="text-xs font-semibold tabular-nums text-muted-foreground">
                        {received !== null ? `${receivedPct.toFixed(0)}%` : "Pending"}
                      </span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-muted">
                      <motion.div
                        className="h-full rounded-full bg-emerald-500"
                        initial={{ width: 0 }}
                        animate={{ width: `${receivedPct}%` }}
                        transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.25 }}
                      />
                    </div>
                    {allocationVariance !== null && (
                      <div
                        className={cn(
                          "flex items-center justify-between rounded-lg px-3 py-2 text-xs",
                          allocationVariance < 0
                            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                            : allocationVariance > 0
                            ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            : "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
                        )}
                      >
                        <span className="font-semibold uppercase tracking-wider">Variance</span>
                        <span className="flex items-center gap-1 font-mono font-bold tabular-nums">
                          {allocationVariance === 0 ? <CheckCircle2 className="size-3.5" /> : allocationVariance < 0 ? <TrendingDown className="size-3.5" /> : <TrendingUp className="size-3.5" />}
                          {allocationVariance > 0 ? "+" : ""}
                          {allocationVariance.toLocaleString()} L
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Financials */}
                  <div className="p-5">
                    <p className="mb-3 flex items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      <Wallet className="size-3.5" /> Financials
                    </p>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                      <Field label="Expected" value={`${expected.toLocaleString()} L`} mono />
                      <Field label="Cost / litre" value={`₦${Number(a.costPerLiter).toFixed(2)}`} mono />
                      <Field label="Transport" value={`₦${Number(a.transportationCost).toLocaleString()}`} mono />
                      <Field label="Product cost" value={`₦${(expected * Number(a.costPerLiter)).toLocaleString(undefined, { maximumFractionDigits: 0 })}`} mono />
                    </dl>
                  </div>

                  {/* Verification */}
                  <div className="p-5">
                    <p className="mb-3 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                      <span className="flex items-center gap-2"><ShieldCheck className="size-3.5" /> Verification</span>
                      <span className="tabular-nums">{verifiedCount}/3</span>
                    </p>
                    <ul className="space-y-1.5">
                      {[
                        { label: "Truck plate", checked: a.truckNumberVerified },
                        { label: "Driver", checked: a.driverVerified },
                        { label: "Waybill manifest", checked: a.waybillVerified },
                      ].map((check) => (
                        <li key={check.label} className="flex items-center gap-2 text-xs">
                          <span
                            className={cn(
                              "flex size-4 items-center justify-center rounded-full",
                              check.checked ? "bg-emerald-500 text-white" : "bg-muted text-transparent",
                            )}
                          >
                            <CheckCircle2 className="size-2.5" />
                          </span>
                          <span className={check.checked ? "font-medium text-foreground" : "text-muted-foreground"}>{check.label}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                {/* Footer: photos + action */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/20 px-5 py-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      <Camera className="size-3.5" /> Arrival photos
                    </span>
                    {a.arrivalPictures && a.arrivalPictures.length > 0 ? (
                      a.arrivalPictures.map((pic, idx) => (
                        <button
                          key={idx}
                          type="button"
                          onClick={() => setSelectedImage(pic)}
                          className="relative size-10 overflow-hidden rounded-lg border border-border/60 transition-transform hover:scale-105"
                        >
                          <Image src={pic} alt={`Arrival ${idx + 1}`} fill className="object-cover" />
                        </button>
                      ))
                    ) : (
                      <span className="text-xs text-muted-foreground">None captured yet</span>
                    )}
                  </div>
                  {(a.status === "DISPATCHED" || a.status === "DELIVERED") && (
                    <div>
                      {a.status === "DISPATCHED" && (
                        <ConfirmArrivalModal allocation={a} onSuccess={() => router.refresh()} />
                      )}
                      {a.status === "DELIVERED" && (
                        <LogDippingModal allocation={a} onSuccess={() => router.refresh()} />
                      )}
                    </div>
                  )}
                </div>
              </Card>
            </RevealItem>
          );
        })}
      </RevealGroup>

      {/* 5. Discharge Dippings Section */}
      {waybill.dippings.length > 0 && (
        <DischargeDippingsTable
          waybillId={waybill.id}
          waybillNumber={waybill.number}
          litersLoaded={totalAllocated}
          dippings={waybill.dippings}
          compatibleTanks={compatibleTanks}
          canEdit={canEditDippings}
        />
      )}

      {/* Manifest Image Lightbox Dialog */}
      <Dialog open={!!selectedImage} onOpenChange={(open) => !open && setSelectedImage(null)}>
        <DialogContent className="max-w-3xl p-2 bg-background/95">
          <DialogHeader className="p-2 pb-0">
            <DialogTitle className="text-sm font-medium">Waybill Manifest Photo</DialogTitle>
          </DialogHeader>
          {selectedImage && (
            <div className="relative w-full h-[65vh] rounded-lg overflow-hidden bg-black/5 flex items-center justify-center">
              <Image
                src={selectedImage}
                alt="Waybill Manifest Document"
                fill
                className="object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
