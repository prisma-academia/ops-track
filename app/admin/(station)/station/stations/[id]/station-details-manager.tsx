"use client";

import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { cn, formatHumanReadableDate, formatHumanReadableDateOnly } from "@/lib/utils";
import { z } from "zod";
import { apiGet, apiPost, apiPatch } from "@/lib/client/api";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { FormField, TextInput } from "@/components/form-field";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  MapPin,
  Store,
  User,
  Truck,
  Flame,
  Fuel,
  Wallet,
  Receipt,
  Settings,
  TrendingUp,
  Plus,
  Droplet,
  Cloud,
  Pencil,
  Check,
  ArrowLeft,
  ArrowRight,
  Lock,
  AlertCircle,
  CheckCircle2,
  CircleAlert,
  Landmark,
  Image as ImageIcon,
} from "lucide-react";
import { AssetTank } from "@/components/asset-tank";
import { motion } from "motion/react";
import { RevealGroup, RevealItem } from "@/components/motion/reveal";
import { CountUp } from "@/components/motion/count-up";
import SpinnerEllipsis from "@/components/spinner-ellipsis";
import { RemainingVolumeBadge } from "@/components/remaining-volume-badge";

const optionalReading = z.preprocess((value) => {
  if (value === "" || value === undefined || value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}, z.number().nonnegative().nullable());

const AddTankSchema = z.object({
  name: z.string().min(1, "Please enter a tank name").max(50),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  capacity: z.coerce.number().positive("Capacity must be positive"),
  currentLiters: optionalReading.optional(),
  waterLevel: optionalReading.optional(),
  temperature: optionalReading.optional(),
}).refine((data) => {
  if (data.currentLiters != null && data.currentLiters > data.capacity) {
    return false;
  }
  return true;
}, {
  message: "Initial stock cannot exceed tank capacity",
  path: ["currentLiters"],
});

const EditTankSchema = z.object({
  name: z.string().min(1, "Please enter a tank name").max(50),
  productType: z.enum(["PMS", "AGO", "DPK", "LPG"]),
  capacity: z.coerce.number().positive("Capacity must be positive"),
  currentLiters: optionalReading.optional(),
  waterLevel: optionalReading.optional(),
  temperature: optionalReading.optional(),
}).refine((data) => {
  if (data.currentLiters != null && data.currentLiters > data.capacity) {
    return false;
  }
  return true;
}, {
  message: "Stock cannot exceed tank capacity",
  path: ["currentLiters"],
});

const AddPumpSchema = z.object({
  name: z.string().min(1, "Please enter a pump name").max(50),
  tankId: z.string().min(1, "Please select a tank"),
  nozzles: z.array(z.object({ name: z.string().min(1) })).min(1),
});

const PRODUCT_ICONS: Record<string, React.ReactNode> = {
  PMS: <Flame size={16} className="text-rose-500" />,
  AGO: <Droplet size={16} className="text-amber-500" />,
  DPK: <Droplet size={16} className="text-blue-500" />,
  LPG: <Cloud size={16} className="text-slate-500" />,
};

const PRODUCT_NAMES: Record<string, string> = {
  PMS: "PMS (Petrol)",
  AGO: "AGO (Diesel)",
  DPK: "DPK (Kerosene)",
  LPG: "LPG (Gas)",
};

function isToday(dateInput: string | Date): boolean {
  const d = new Date(dateInput);
  const now = new Date();
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

const StatusBadge = ({ status }: { status: string }) => {
  switch (status) {
    case "ACTIVE":
      return <Badge variant="outline" className="text-emerald-600 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30 text-[10px] ml-2">Active</Badge>;
    case "MAINTENANCE":
      return <Badge variant="outline" className="text-amber-600 border-amber-200 bg-amber-50 dark:bg-amber-950/30 text-[10px] ml-2">Maintenance</Badge>;
    case "OFFLINE":
      return <Badge variant="outline" className="text-stone-600 border-stone-200 bg-stone-50 dark:bg-stone-900/30 text-[10px] ml-2">Offline</Badge>;
    case "ISSUE":
      return <Badge variant="outline" className="text-rose-600 border-rose-200 bg-rose-50 dark:bg-rose-950/30 text-[10px] ml-2">Issue</Badge>;
    default:
      return null;
  }
};

function statusClass(status: string) {
  if (status === "APPROVED") return "text-emerald-600 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/30";
  if (status === "REJECTED") return "text-rose-600 border-rose-200 bg-rose-50 dark:bg-rose-950/30";
  return "text-amber-600 border-amber-200 bg-amber-50 dark:bg-amber-950/30";
}

function StatusPill({ status }: { status: string }) {
  return (
    <Badge variant="outline" className={cn("mt-1 text-[9px] font-semibold", statusClass(status))}>
      {status}
    </Badge>
  );
}

function ActivityRow({
  accent,
  left,
  right,
}: {
  accent: string;
  left: React.ReactNode;
  right: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border border-border/50 bg-muted/20 p-3 transition-colors hover:bg-muted/40">
      <span className={cn("h-9 w-1 shrink-0 rounded-full", accent)} />
      <div className="min-w-0 flex-1">{left}</div>
      <div className="shrink-0 text-right">{right}</div>
    </div>
  );
}

function ActivityCard({
  title,
  description,
  icon,
  tone,
  href,
  loading,
  isEmpty,
  emptyText,
  children,
}: {
  title: string;
  description: string;
  icon: React.ReactNode;
  tone: string;
  href: string;
  loading: boolean;
  isEmpty: boolean;
  emptyText: string;
  children: React.ReactNode;
}) {
  return (
    <Card className="flex flex-col gap-0 border-border/60 py-0 shadow-sm">
      <CardHeader className="block border-b border-border/50 px-5 py-4">
        <div className="flex w-full items-center gap-3">
          <div className={cn("flex size-10 shrink-0 items-center justify-center rounded-xl ring-1", tone)}>{icon}</div>
          <div className="min-w-0 flex-1">
            <CardTitle className="text-base font-semibold">{title}</CardTitle>
            <CardDescription className="text-xs">{description}</CardDescription>
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex-1 space-y-2.5 p-4">
        {loading ? (
          <div className="flex items-center justify-center py-10 text-xs text-muted-foreground">
            <SpinnerEllipsis />
          </div>
        ) : isEmpty ? (
          <p className="py-10 text-center text-xs text-muted-foreground">{emptyText}</p>
        ) : (
          children
        )}
      </CardContent>
      <div className="border-t border-border/50 p-3">
        <Button variant="ghost" size="sm" asChild className="h-9 w-full gap-1.5 rounded-xl text-xs font-semibold text-primary hover:text-primary">
          <Link href={href}>
            View all <ArrowRight size={12} />
          </Link>
        </Button>
      </div>
    </Card>
  );
}

export function StationDetailsManager({
  station,
  canEditTank = true,
  initialLedger,
}: {
  station: any;
  canEditTank?: boolean;
  initialLedger?: {
    expectedRevenue: number;
    totalReceived: number;
    balance: number;
    overpayment: number;
    underpayment: number;
    totalSalesCount: number;
    varianceItems?: any[];
  };
}) {
  const router = useRouter();
  const [activeDialog, setActiveDialog] = useState<string | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [nozzleCount, setNozzleCount] = useState<number>(1);

  const [recentSales, setRecentSales] = useState<any[]>([]);
  const [recentExpenses, setRecentExpenses] = useState<any[]>([]);
  const [recentWaybills, setRecentWaybills] = useState<any[]>([]);
  const [stationLedger, setStationLedger] = useState(initialLedger || null);
  const [overviewLoading, setOverviewLoading] = useState(true);

  const tankForm = useForm({
    resolver: zodResolver(AddTankSchema),
    defaultValues: { name: "", productType: "PMS" as any, capacity: "" as any, currentLiters: "" as any, waterLevel: null, temperature: null },
  });

  const [editingTank, setEditingTank] = useState<any | null>(null);

  const editTankForm = useForm({
    resolver: zodResolver(EditTankSchema),
    defaultValues: { name: "", productType: "PMS" as any, capacity: "" as any, currentLiters: "" as any, waterLevel: null, temperature: null },
  });

  const pumpForm = useForm({
    resolver: zodResolver(AddPumpSchema),
    defaultValues: { name: "", tankId: "", nozzles: [{ name: "Nozzle A" }] },
  });

  const handleNozzleCountChange = (count: number) => {
    setNozzleCount(count);
    const newNozzles = Array.from({ length: count }, (_, i) => ({
      name: `Nozzle ${String.fromCharCode(65 + i)}`,
    }));
    pumpForm.setValue("nozzles", newNozzles, { shouldValidate: true });
  };

  const handleAddTank = tankForm.handleSubmit(async (values) => {
    setApiError(null);
    const payload = { ...values, stationId: station.id };
    const res = await apiPost(`/api/tenant/stations/${station.id}/tanks`, payload);
    if (res.error) {
      setApiError(res.error.message);
    } else {
      closeDialog();
    }
  });

  const handleAddPump = pumpForm.handleSubmit(async (values) => {
    setApiError(null);
    const payload = { ...values, stationId: station.id };
    const res = await apiPost(`/api/tenant/stations/${station.id}/pumps`, payload);
    if (res.error) {
      setApiError(res.error.message);
    } else {
      closeDialog();
    }
  });

  const closeDialog = () => {
    setActiveDialog(null);
    setApiError(null);
    setNozzleCount(1);
    setEditingTank(null);
    tankForm.reset({ name: "", productType: "PMS" as any, capacity: "" as any, currentLiters: "" as any, waterLevel: null, temperature: null });
    editTankForm.reset({ name: "", productType: "PMS" as any, capacity: "" as any, currentLiters: "" as any, waterLevel: null, temperature: null });
    pumpForm.reset({ name: "", tankId: "", nozzles: [{ name: "Nozzle A" }] });
    router.refresh();
  };


  const handleEditTank = editTankForm.handleSubmit(async (values) => {
    if (!editingTank || !canEditTank) return;
    setApiError(null);

    const hasRecords = Boolean(
      (editingTank._count?.dippings ?? 0) > 0 ||
      (editingTank._count?.waybillDippings ?? 0) > 0 ||
      (editingTank._count?.pumps ?? 0) > 0 ||
      (editingTank._count?.stockMovements ?? 0) > 1 ||
      (editingTank.stockMovements && editingTank.stockMovements.length > 0) ||
      (editingTank.dippingSessions && editingTank.dippingSessions.length > 0) ||
      (station.pumps?.some((p: any) => p.tankId === editingTank.id))
    );

    const effectiveStock = Number(editingTank.currentLiters || 0);
    if (values.capacity < effectiveStock) {
      setApiError(`Tank capacity cannot be reduced below current stock (${effectiveStock.toLocaleString()} L).`);
      return;
    }

    const payload: any = {
      name: values.name,
      waterLevel: values.waterLevel,
      temperature: values.temperature,
      capacity: values.capacity,
    };
    if (!hasRecords) {
      payload.productType = values.productType;
      payload.currentLiters = values.currentLiters;
    }

    const res = await apiPatch(`/api/tenant/stations/${station.id}/tanks/${editingTank.id}`, payload);
    if (res.error) {
      setApiError(res.error.message);
    } else {
      closeDialog();
    }
  });

  const openEditTankDialog = (tank: any, e?: React.MouseEvent) => {
    if (!canEditTank) return;
    if (e) {
      e.preventDefault();
      e.stopPropagation();
    }
    setEditingTank(tank);
    editTankForm.reset({
      name: tank.name || "",
      productType: tank.productType || "PMS",
      capacity: tank.capacity != null ? String(tank.capacity) : ("" as any),
      currentLiters: tank.currentLiters != null ? String(tank.currentLiters) : ("" as any),
      waterLevel: tank.waterLevel != null ? String(tank.waterLevel) : null,
      temperature: tank.temperature != null ? String(tank.temperature) : null,
    });
    setActiveDialog("edit-tank");
  };

  const openAddTankDialog = () => {
    const nextTankIndex = (station.tanks?.length || 0) + 1;
    tankForm.reset({
      name: `TANK ${nextTankIndex}`,
      productType: "PMS",
      capacity: "" as any,
      currentLiters: "" as any,
      waterLevel: null,
      temperature: null,
    });
    setActiveDialog("add-tank");
  };

  const openAddPumpDialog = () => {
    const nextPumpIndex = (station.pumps?.length || 0) + 1;
    pumpForm.reset({
      name: `PUMP ${nextPumpIndex}`,
      tankId: station.tanks?.[0]?.id || "",
      nozzles: [{ name: "Nozzle A" }]
    });
    setActiveDialog("add-pump");
  };

  useEffect(() => {
    let cancelled = false;

    async function loadOverview() {
      setOverviewLoading(true);
      const base = `/api/tenant/stations/${station.id}`;
      const [salesRes, expensesRes, waybillRes, stationRes] = await Promise.all([
        apiGet<any[]>(`${base}/sales-logs?page=1&take=3&status=APPROVED`),
        apiGet<any[]>(`${base}/expenses?page=1&take=3`),
        apiGet<any[]>(`${base}/waybills?page=1&take=3`),
        apiGet<any>(`${base}`),
      ]);

      if (cancelled) return;

      setRecentSales(Array.isArray(salesRes.data) ? salesRes.data.slice(0, 3) : []);
      const expenses = Array.isArray(expensesRes.data) ? expensesRes.data.slice(0, 3) : [];
      setRecentExpenses(expenses);
      const waybills = Array.isArray(waybillRes.data) ? waybillRes.data.slice(0, 3) : [];
      setRecentWaybills(waybills);
      if (stationRes.data?.ledgerSummary) {
        setStationLedger(stationRes.data.ledgerSummary);
      }
      setOverviewLoading(false);
    }

    loadOverview();
    return () => { cancelled = true; };
  }, [station.id]);

  // Derive managers from staff
  const managers = Array.isArray(station.staff) ? station.staff : [];
  const managerNames = managers.length > 0
    ? managers.map((m: any) => `${m.firstName ?? ""} ${m.lastName ?? ""}`.trim() || m.email).join(", ")
    : "Unassigned";

  // Derive latest prices per product type from priceControls
  const latestPrices: Record<string, number> = {};
  if (station.priceControls) {
    // Sort descending by effectiveFrom so newest is first
    const sortedPrices = [...station.priceControls].sort((a: any, b: any) => new Date(b.effectiveFrom).getTime() - new Date(a.effectiveFrom).getTime());
    sortedPrices.forEach(pc => {
      if (!latestPrices[pc.productType]) {
        latestPrices[pc.productType] = pc.pricePerLiter;
      }
    });
  }

  const ledgerBalance = stationLedger?.balance ?? 0;
  const isUnderpayment = ledgerBalance < 0;
  const isOverpayment = ledgerBalance > 0;
  const expectedRevenue = stationLedger?.expectedRevenue ?? 0;
  const totalReceived = stationLedger?.totalReceived ?? 0;
  const ledgerTone = isUnderpayment
    ? {
        label: "Shortfall",
        text: "text-rose-600 dark:text-rose-400",
        badge: "text-rose-700 border-rose-200 bg-rose-50 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900/60",
        Icon: CircleAlert,
      }
    : isOverpayment
    ? {
        label: "Surplus",
        text: "text-emerald-600 dark:text-emerald-400",
        badge: "text-emerald-700 border-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60",
        Icon: CheckCircle2,
      }
    : {
        label: "Reconciled",
        text: "text-foreground",
        badge: "text-stone-600 border-stone-200 bg-stone-50 dark:bg-stone-900/40 dark:text-stone-300 dark:border-stone-700",
        Icon: CheckCircle2,
      };
  const LedgerStatusIcon = ledgerTone.Icon;
  const money = (value: number) =>
    `₦${Math.abs(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const tanks = Array.isArray(station.tanks) ? station.tanks : [];
  const remainingByProduct = tanks.reduce(
    (acc: Record<string, number>, tank: any) => {
      const product = tank.productType as string;
      if (product) acc[product] = (acc[product] || 0) + Number(tank.currentLiters || 0);
      return acc;
    },
    {} as Record<string, number>,
  );
  const remainingVolume = tanks.reduce((sum: number, tank: any) => sum + Number(tank.currentLiters || 0), 0);
  const tankCapacity = tanks.reduce((sum: number, tank: any) => sum + Number(tank.capacity || 0), 0);

  const collectionRate = expectedRevenue > 0 ? Math.max(0, Math.min(100, (totalReceived / expectedRevenue) * 100)) : 0;

  const shortageList = (stationLedger?.varianceItems || []).filter((item: any) => item.variance < 0);

  return (
    <div className="space-y-6">
      {/* ---------------- STATION PROFILE ---------------- */}
      <RevealItem standalone>
        <Card className="gap-0 overflow-hidden border-border/60 py-0 shadow-sm">
          {/* Identity */}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
            <Button variant="ghost" size="icon" asChild className="size-9 shrink-0 rounded-full text-muted-foreground hover:text-foreground">
              <Link href="/admin/station/stations" aria-label="Back to stations">
                <ArrowLeft className="size-4" />
              </Link>
            </Button>

            <motion.div
              initial={{ scale: 0.85, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: "spring", stiffness: 260, damping: 22 }}
              className="relative size-14 shrink-0 overflow-hidden rounded-2xl border border-border/60 bg-muted"
            >
              {station.imageUrl ? (
                <img src={station.imageUrl} alt={station.name} className="size-full object-cover" />
              ) : (
                <div className="flex size-full items-center justify-center bg-primary/10 text-primary">
                  <Store size={22} />
                </div>
              )}
            </motion.div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-xl font-semibold tracking-tight text-foreground">{station.name}</h1>
                <Badge variant="outline" className="h-5 px-2 font-mono text-[10px]">{station.code}</Badge>
              </div>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                <span className="flex items-center gap-1">
                  <MapPin size={12} />
                  {[station.location, station.ward, station.lga, station.state].filter(Boolean).join(", ") || "No address recorded"}
                </span>
                <span className="flex items-center gap-1">
                  <User size={12} />
                  {managerNames}
                </span>
                {(station.latitude != null || station.longitude != null) && (
                  <span className="hidden font-mono sm:inline">
                    {[
                      station.latitude != null ? Number(station.latitude).toFixed(4) : null,
                      station.longitude != null ? Number(station.longitude).toFixed(4) : null,
                    ].filter(Boolean).join(", ")}
                    {station.altitude != null ? ` · ${Number(station.altitude).toFixed(0)}m` : ""}
                  </span>
                )}
              </p>
            </div>

            <Button variant="outline" asChild className="shrink-0 gap-2 rounded-full">
              <Link href={`/admin/station/stations/${station.id}/edit`}>
                <Pencil className="size-3.5" />
                Edit
              </Link>
            </Button>
          </div>

          {/* Financial strip */}
          <RevealGroup className="grid grid-cols-2 border-t border-border/60 md:grid-cols-4 md:divide-x md:divide-border/60">
            {[
              { label: "Expected", value: money(expectedRevenue), sub: "Revenue from recorded sales", cls: "text-foreground" },
              { label: "Collected", value: money(totalReceived), sub: `${collectionRate.toFixed(0)}% of expected`, cls: "text-foreground", bar: true },
              {
                label: isOverpayment ? "Surplus" : "Shortfall",
                value: isOverpayment ? money(stationLedger?.overpayment ?? 0) : money(stationLedger?.underpayment ?? 0),
                sub: ledgerTone.label,
                cls: ledgerTone.text,
              },
              { label: "Sales logs", value: String(stationLedger?.totalSalesCount ?? 0), sub: "Reconciled", cls: "text-foreground" },
            ].map((stat) => (
              <RevealItem key={stat.label} className="border-b border-border/60 px-5 py-3.5 md:border-b-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{stat.label}</p>
                <p className={cn("mt-1 font-mono text-lg font-semibold tracking-tight tabular-nums", stat.cls)}>
                  <CountUp value={stat.value} />
                </p>
                {stat.bar ? (
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-muted">
                    <motion.div
                      className="h-full rounded-full bg-emerald-500"
                      initial={{ width: 0 }}
                      animate={{ width: `${collectionRate}%` }}
                      transition={{ duration: 0.9, ease: [0.22, 1, 0.36, 1], delay: 0.3 }}
                    />
                  </div>
                ) : (
                  <p className="mt-1 text-[11px] text-muted-foreground">{stat.sub}</p>
                )}
              </RevealItem>
            ))}
          </RevealGroup>

          {/* Prices */}
          <RevealGroup className="grid grid-cols-2 border-t border-border/60 bg-muted/20 sm:grid-cols-4 sm:divide-x sm:divide-border/60">
            {["PMS", "AGO", "DPK", "LPG"].map((product) => {
              const price = latestPrices[product];
              return (
                <RevealItem key={product} className="flex items-center gap-2.5 px-5 py-3">
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-background shadow-xs ring-1 ring-border/60">
                    {PRODUCT_ICONS[product] || <Flame size={14} />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">{product}</p>
                    <p className="truncate font-mono text-sm font-semibold tabular-nums text-foreground">
                      {price != null ? (
                        <>
                          <CountUp value={`₦${Number(price).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`} />
                          <span className="text-[10px] font-normal text-muted-foreground"> /L</span>
                        </>
                      ) : (
                        "-"
                      )}
                    </p>
                  </div>
                </RevealItem>
              );
            })}
          </RevealGroup>
        </Card>
      </RevealItem>

      {/* ---------------- ACTIVITY SNAPSHOT ---------------- */}
      <div className="grid gap-6 md:grid-cols-3">
        <ActivityCard
          title="Recent Sales"
          description="Last 3 recorded sales logs"
          icon={<TrendingUp size={18} />}
          tone="bg-emerald-500/10 text-emerald-500 ring-emerald-500/20"
          href={`/admin/station/sales-reports?stationId=${station.id}`}
          loading={overviewLoading}
          isEmpty={recentSales.length === 0}
          emptyText="No sales recorded yet."
        >
          {recentSales.slice(0, 3).map((sale) => {
            const revenue = Number(sale.amountPos) + Number(sale.amountTransfer);
            return (
              <ActivityRow
                key={sale.id}
                accent="bg-emerald-500"
                left={
                  <>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="font-mono text-[10px]">{sale.productType}</Badge>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {formatHumanReadableDateOnly(sale.logDate)}
                      </span>
                    </div>
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {Number(sale.litersSold).toLocaleString()} L
                    </p>
                  </>
                }
                right={
                  <>
                    <p className="font-mono text-sm font-bold text-foreground">
                      ₦{revenue.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </p>
                    <StatusPill status={sale.status ?? "PENDING"} />
                  </>
                }
              />
            );
          })}
        </ActivityCard>

        <ActivityCard
          title="Recent Expenses"
          description="Last 3 recorded expenses"
          icon={<Wallet size={18} />}
          tone="bg-amber-500/10 text-amber-500 ring-amber-500/20"
          href={`/admin/station/expenses?stationId=${station.id}`}
          loading={overviewLoading}
          isEmpty={recentExpenses.length === 0}
          emptyText="No expenses recorded yet."
        >
          {recentExpenses.slice(0, 3).map((expense) => {
            const expenseDate = expense.expenseDate || expense.createdAt;
            return (
              <ActivityRow
                key={expense.id}
                accent="bg-amber-500"
                left={
                  <>
                    <div className="flex items-center gap-2">
                      <Badge variant="secondary" className="text-[10px]">
                        {expense.category?.replace(/_/g, " ") || "EXPENSE"}
                      </Badge>
                      <span className="truncate text-[11px] text-muted-foreground">
                        {expenseDate ? formatHumanReadableDateOnly(expenseDate) : "-"}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-muted-foreground">
                      {expense.description || "No description"}
                    </p>
                  </>
                }
                right={
                  <>
                    <p className="font-mono text-sm font-bold text-foreground">
                      ₦{Number(expense.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </p>
                    {expense.status && <StatusPill status={expense.status} />}
                  </>
                }
              />
            );
          })}
        </ActivityCard>

        <ActivityCard
          title="Recent Waybills"
          description="Last 3 fuel deliveries"
          icon={<Truck size={18} />}
          tone="bg-blue-500/10 text-blue-500 ring-blue-500/20"
          href={`/admin/station/waybills?stationId=${station.id}`}
          loading={overviewLoading}
          isEmpty={recentWaybills.length === 0}
          emptyText="No waybill deliveries yet."
        >
          {recentWaybills.slice(0, 3).map((wb) => {
            const productType = wb.waybill?.productType || wb.productType || "PMS";
            const dispatchedAt = wb.waybill?.dispatchedAt || wb.dispatchedAt;
            const qty = Number(wb.litersToDispense || wb.litersReceived || 0);
            return (
              <ActivityRow
                key={wb.id}
                accent="bg-blue-500"
                left={
                  <div className="flex items-center gap-2">
                    <Badge variant="secondary" className="font-mono text-[10px]">{productType}</Badge>
                    <span className="truncate text-[11px] text-muted-foreground">
                      {dispatchedAt ? formatHumanReadableDate(dispatchedAt).split(" ").slice(0, 3).join(" ") : "-"}
                    </span>
                  </div>
                }
                right={
                  <p className="font-mono text-sm font-bold text-foreground">{qty.toLocaleString()} L</p>
                }
              />
            );
          })}
        </ActivityCard>
      </div>

      {/* ---------------- TANK OVERVIEW ---------------- */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-stone-800 pb-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-bold text-foreground">Tank Overview</h2>
              <RemainingVolumeBadge
                volume={remainingVolume}
                capacity={tankCapacity}
                byProduct={remainingByProduct}
              />
            </div>
            <p className="text-xs text-muted-foreground">On-hand stock across all tanks. Adequate is normal operating range, Low is a reorder, Critical is a run-out risk.</p>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={openAddTankDialog} className="h-8 gap-1.5 text-xs">
              <Plus size={14} className="text-primary" />
              Add Tank
            </Button>
            <Button size="sm" variant="outline" onClick={openAddPumpDialog} className="h-8 gap-1.5 text-xs">
              <Plus size={14} className="text-primary" />
              Add Pump
            </Button>
          </div>
        </div>

        {station.tanks.length === 0 ? (
          <div className="w-full flex flex-col items-center justify-center py-16 px-4 border border-dashed border-stone-200 dark:border-stone-800 rounded-2xl bg-stone-50/50 dark:bg-stone-900/10 text-center">
            <div className="size-12 rounded-full bg-primary/10 flex items-center justify-center text-primary mb-4">
              <Droplet size={24} />
            </div>
            <h3 className="text-base font-bold text-foreground mb-1">No Tanks Configured</h3>
            <p className="text-xs text-muted-foreground max-w-sm mb-6">
              Add storage tanks to start tracking fuel levels at this station.
            </p>
            <Button onClick={openAddTankDialog} className="gap-2 shadow-xs text-xs h-9">
              <Plus size={15} />
              Add Storage Tank
            </Button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {station.tanks.map((tank: any) => {
              const currentLitres = Number(tank.currentLiters || 0);
              const capacity = Number(tank.capacity);
              const tankPumps = station.pumps.filter((p: any) => p.tankId === tank.id);
              const nozzleCount = tankPumps.reduce((sum: number, p: any) => sum + (p.nozzles?.length ?? 0), 0);

              const lastClosing = tank.dippingSessions?.[0]?.closings?.[0];

              return (
                <div key={tank.id} className="flex items-stretch gap-2">
                  <div className="relative group flex-1 min-w-0">
                    <Link href={`/admin/station/stations/${station.id}/tanks/${tank.id}`}>
                      <AssetTank
                        variant="compact"
                        currentLitres={currentLitres}
                        maxCapacity={capacity}
                        label={tank.name}
                        type={tank.productType === "LPG" ? "gas" : "fuel"}
                        productLabel={tank.productType}
                        waterLevel={tank.waterLevel == null ? null : Number(tank.waterLevel)}
                        temperature={tank.temperature == null ? null : Number(tank.temperature)}
                        lastClosingDip={lastClosing ? Number(lastClosing.closingLiters) : null}
                        lastClosingAt={lastClosing ? formatHumanReadableDate(lastClosing.recordedAt) : null}
                        className="group-hover:border-primary/40 group-hover:shadow-md transition-all duration-200 pt-8 h-full"
                        rightSide={
                          <div className="flex flex-col justify-center gap-3 pr-1">
                            <div className="flex flex-col items-center gap-1" title={`${tankPumps.length} Pumps`}>
                              <div className="size-8 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                                <Fuel size={16} />
                              </div>
                              <span className="text-xs font-bold font-mono text-foreground">{tankPumps.length}</span>
                            </div>
                            <div className="flex flex-col items-center gap-1" title={`${nozzleCount} Nozzles`}>
                              <div className="size-8 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                                <Droplet size={16} />
                              </div>
                              <span className="text-xs font-bold font-mono text-foreground">{nozzleCount}</span>
                            </div>
                          </div>
                        }
                      />
                    </Link>
                    <div className="absolute top-3 left-3 right-3 flex items-center justify-between gap-1 pointer-events-none">
                      <Badge variant="outline" className="font-mono text-[9px] bg-background/80 backdrop-blur-sm pointer-events-auto">
                        {tank.productType}
                      </Badge>
                      <div className="flex items-center gap-1.5 pointer-events-auto">
                        <StatusBadge status={tank.status || "ACTIVE"} />
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add Tank Dialog */}
      {activeDialog === "add-tank" && (
        <Dialog open={true} onOpenChange={closeDialog}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Droplet className="size-5 text-primary" />
                Add Storage Tank
              </DialogTitle>
              <DialogDescription className="text-xs">
                Configure a new fuel storage tank for this station.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleAddTank} className="space-y-4 pt-2">
              <FormField label="Tank Name" htmlFor="t_name" error={tankForm.formState.errors.name?.message}>
                <TextInput id="t_name" placeholder="e.g. PMS Tank 1" {...tankForm.register("name")} />
              </FormField>
              
              <FormField label="Product Type" htmlFor="t_prod" error={tankForm.formState.errors.productType?.message}>
                <select id="t_prod" className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full" {...tankForm.register("productType")}>
                  <option value="PMS">PMS (Petrol)</option>
                  <option value="AGO">AGO (Diesel)</option>
                  <option value="DPK">DPK (Kerosene)</option>
                  <option value="LPG">LPG (Gas)</option>
                </select>
              </FormField>

              <div className="grid grid-cols-2 gap-4">
                <FormField label="Liters Capacity" htmlFor="t_cap" error={tankForm.formState.errors.capacity?.message}>
                  <Controller
                    name="capacity"
                    control={tankForm.control}
                    render={({ field }) => (
                      <FormattedNumberInput
                        id="t_cap"
                        placeholder="e.g. 45000"
                        value={field.value as string | number}
                        onChange={(e: any) => field.onChange(e.target.value)}
                        prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />}
                      />
                    )}
                  />
                </FormField>

                <FormField label="Initial Stock (L, optional)" htmlFor="t_init" error={tankForm.formState.errors.currentLiters?.message}>
                  <Controller
                    name="currentLiters"
                    control={tankForm.control}
                    render={({ field }) => (
                      <FormattedNumberInput
                        id="t_init"
                        placeholder="e.g. 15000"
                        value={(field.value ?? "") as string | number}
                        onChange={(e: any) => field.onChange(e.target.value)}
                        prefixIcon={<Flame className="w-4 h-4 text-emerald-500" />}
                      />
                    )}
                  />
                </FormField>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <FormField label="Water level (L, optional)" htmlFor="t_water" error={tankForm.formState.errors.waterLevel?.message}>
                  <Controller
                    name="waterLevel"
                    control={tankForm.control}
                    render={({ field }) => (
                      <FormattedNumberInput
                        id="t_water"
                        placeholder="e.g. 12"
                        value={(field.value ?? "") as string | number}
                        onChange={(e: any) => field.onChange(e.target.value)}
                      />
                    )}
                  />
                </FormField>
                <FormField label="Temperature (°C, optional)" htmlFor="t_temp" error={tankForm.formState.errors.temperature?.message}>
                  <Controller
                    name="temperature"
                    control={tankForm.control}
                    render={({ field }) => (
                      <FormattedNumberInput
                        id="t_temp"
                        placeholder="e.g. 28"
                        value={(field.value ?? "") as string | number}
                        onChange={(e: any) => field.onChange(e.target.value)}
                      />
                    )}
                  />
                </FormField>
              </div>

              {apiError && <p className="text-xs text-red-600">{apiError}</p>}

              <DialogFooter className="pt-4">
                <Button type="button" variant="outline" onClick={closeDialog} disabled={tankForm.formState.isSubmitting}>Cancel</Button>
                <Button type="submit" disabled={tankForm.formState.isSubmitting} className="gap-2">
                  {tankForm.formState.isSubmitting ? <><SpinnerEllipsis /><span>Creating...</span></> : "Create Tank"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* Add Pump Dialog */}
      {activeDialog === "add-pump" && (
        <Dialog open={true} onOpenChange={closeDialog}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <Fuel className="size-5 text-primary" />
                Add Dispenser / Pump
              </DialogTitle>
              <DialogDescription className="text-xs">
                Add a fuel dispenser pump and assign which tank it draws from.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleAddPump} className="space-y-4 pt-2">
              <FormField label="Pump Name" htmlFor="p_name" error={pumpForm.formState.errors.name?.message}>
                <TextInput id="p_name" placeholder="e.g. Pump 1" {...pumpForm.register("name")} />
              </FormField>

              <FormField label="Draws From Tank" htmlFor="p_tank" error={pumpForm.formState.errors.tankId?.message}>
                <select id="p_tank" className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full" {...pumpForm.register("tankId")}>
                  <option value="">Select tank...</option>
                  {station.tanks.map((t: any) => (
                    <option key={t.id} value={t.id}>{t.name} ({t.productType})</option>
                  ))}
                </select>
              </FormField>

              <FormField label="Number of Nozzles" htmlFor="p_nozzle_count" error={pumpForm.formState.errors.nozzles?.message}>
                <select
                  id="p_nozzle_count"
                  className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full font-medium"
                  value={nozzleCount}
                  onChange={(e) => handleNozzleCountChange(Number(e.target.value))}
                >
                  <option value={1}>1 Nozzle</option>
                  <option value={2}>2 Nozzles</option>
                  <option value={3}>3 Nozzles</option>
                  <option value={4}>4 Nozzles</option>
                </select>
              </FormField>

              {apiError && <p className="text-xs text-red-600">{apiError}</p>}

              <DialogFooter className="pt-4">
                <Button type="button" variant="outline" onClick={closeDialog} disabled={pumpForm.formState.isSubmitting}>Cancel</Button>
                <Button type="submit" disabled={pumpForm.formState.isSubmitting} className="gap-2">
                  {pumpForm.formState.isSubmitting ? <><SpinnerEllipsis /><span>Creating...</span></> : "Create Pump"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {/* Edit Tank Dialog */}
      {activeDialog === "edit-tank" && editingTank && canEditTank && (() => {
        const editingTankHasRecords = Boolean(
          (editingTank._count?.dippings ?? 0) > 0 ||
          (editingTank._count?.waybillDippings ?? 0) > 0 ||
          (editingTank._count?.pumps ?? 0) > 0 ||
          (editingTank._count?.stockMovements ?? 0) > 1 ||
          (editingTank.stockMovements && editingTank.stockMovements.length > 0) ||
          (editingTank.dippingSessions && editingTank.dippingSessions.length > 0) ||
          (station.pumps?.some((p: any) => p.tankId === editingTank.id))
        );

        return (
          <Dialog open={true} onOpenChange={closeDialog}>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Pencil className="size-5 text-primary" />
                  Edit Tank Information
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Update parameters and details for {editingTank.name}.
                </DialogDescription>
              </DialogHeader>

              {editingTankHasRecords && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300 flex items-start gap-2.5">
                  <AlertCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="font-semibold">Protected Tank Records</p>
                    <p className="text-[11px] text-amber-700/90 dark:text-amber-300/80 leading-relaxed">
                      Product type and current stock are locked because this tank has operational records (pumps, dippings, or stock ledger entries).
                    </p>
                  </div>
                </div>
              )}

              <form onSubmit={handleEditTank} className="space-y-4 pt-2">
                <FormField label="Tank Name" htmlFor="et_name" error={editTankForm.formState.errors.name?.message}>
                  <TextInput id="et_name" placeholder="e.g. PMS Tank 1" {...editTankForm.register("name")} />
                </FormField>
                
                <FormField
                  label={
                    <div className="flex items-center justify-between">
                      <span>Product Type</span>
                      {editingTankHasRecords && (
                        <span className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1 font-normal">
                          <Lock className="size-3" /> Locked (records exist)
                        </span>
                      )}
                    </div>
                  }
                  htmlFor="et_prod"
                  error={editTankForm.formState.errors.productType?.message}
                >
                  <select
                    id="et_prod"
                    disabled={editingTankHasRecords}
                    className="rounded border border-input bg-background text-foreground px-3 py-2 text-sm w-full disabled:opacity-60 disabled:bg-muted/50 disabled:cursor-not-allowed"
                    {...editTankForm.register("productType")}
                  >
                    <option value="PMS">PMS (Petrol)</option>
                    <option value="AGO">AGO (Diesel)</option>
                    <option value="DPK">DPK (Kerosene)</option>
                    <option value="LPG">LPG (Gas)</option>
                  </select>
                </FormField>

                <div className="grid grid-cols-2 gap-4">
                  <FormField label="Liters Capacity" htmlFor="et_cap" error={editTankForm.formState.errors.capacity?.message}>
                    <Controller
                      name="capacity"
                      control={editTankForm.control}
                      render={({ field }) => (
                        <FormattedNumberInput
                          id="et_cap"
                          placeholder="e.g. 45000"
                          value={field.value as string | number}
                          onChange={(e: any) => field.onChange(e.target.value)}
                          prefixIcon={<Droplet className="w-4 h-4 text-muted-foreground" />}
                        />
                      )}
                    />
                  </FormField>

                  <FormField
                    label={
                      <div className="flex items-center justify-between">
                        <span>Current Stock (L)</span>
                        {editingTankHasRecords && (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400 flex items-center gap-1 font-normal">
                            <Lock className="size-3" /> Managed by ops
                          </span>
                        )}
                      </div>
                    }
                    htmlFor="et_liters"
                    error={editTankForm.formState.errors.currentLiters?.message}
                  >
                    <Controller
                      name="currentLiters"
                      control={editTankForm.control}
                      render={({ field }) => (
                        <FormattedNumberInput
                          id="et_liters"
                          disabled={editingTankHasRecords}
                          placeholder="e.g. 15000"
                          value={(field.value ?? "") as string | number}
                          onChange={(e: any) => field.onChange(e.target.value)}
                          prefixIcon={<Flame className="w-4 h-4 text-emerald-500" />}
                          className={editingTankHasRecords ? "opacity-60 bg-muted/50 cursor-not-allowed pointer-events-none" : ""}
                        />
                      )}
                    />
                  </FormField>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <FormField label="Water level (L, optional)" htmlFor="et_water" error={editTankForm.formState.errors.waterLevel?.message}>
                    <Controller
                      name="waterLevel"
                      control={editTankForm.control}
                      render={({ field }) => (
                        <FormattedNumberInput
                          id="et_water"
                          placeholder="e.g. 12"
                          value={(field.value ?? "") as string | number}
                          onChange={(e: any) => field.onChange(e.target.value)}
                        />
                      )}
                    />
                  </FormField>
                  <FormField label="Temperature (°C, optional)" htmlFor="et_temp" error={editTankForm.formState.errors.temperature?.message}>
                    <Controller
                      name="temperature"
                      control={editTankForm.control}
                      render={({ field }) => (
                        <FormattedNumberInput
                          id="et_temp"
                          placeholder="e.g. 28"
                          value={(field.value ?? "") as string | number}
                          onChange={(e: any) => field.onChange(e.target.value)}
                        />
                      )}
                    />
                  </FormField>
                </div>

                {apiError && <p className="text-xs text-red-600">{apiError}</p>}

                <DialogFooter className="pt-4">
                  <Button type="button" variant="outline" onClick={closeDialog} disabled={editTankForm.formState.isSubmitting}>Cancel</Button>
                  <Button type="submit" disabled={editTankForm.formState.isSubmitting} className="gap-2">
                    {editTankForm.formState.isSubmitting ? <><SpinnerEllipsis /><span>Saving...</span></> : "Save Changes"}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        );
      })()}
    </div>
  );
}
