"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { Settings02Icon } from "@hugeicons/core-free-icons";
import {
  ArrowUpRight,
  Banknote,
  CheckCircle2,
  ChevronsUpDown,
  CircleDashed,
  Clock,
  Loader2,
  Plus,
  Settings,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Command,
  CommandGroup,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { apiPatch, apiPost } from "@/lib/client/api";
import { formatHumanReadableDate } from "@/lib/utils";
import type { PayrollSettings } from "@/lib/payroll/settings";
import type { PayrollPeriodRow } from "@/lib/payroll/periods";
import {
  CalendarAvatar,
  FilterPills,
  MetaLine,
  PAYMENT_METHOD_MAP,
  PillMeter,
  TrackerShell,
  fmtMoney,
  periodKindBadge,
  periodVisual,
  personLabel,
} from "./payroll-shared";

type PayrollUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

type StationWithStaff = {
  id: string;
  name: string;
  code: string;
  staff: PayrollUser[];
};

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function periodStaffHref(period: PayrollPeriodRow) {
  return `/admin/station/payroll/${encodeURIComponent(period.id)}`;
}

export function PayrollManager({
  periods,
  payrollConfig,
  stations,
  bankAccounts,
  canWrite,
}: {
  periods: PayrollPeriodRow[];
  payrollConfig: PayrollSettings;
  stations: StationWithStaff[];
  bankAccounts: { id: string; bankName: string; accountName: string; accountNumber: string }[];
  canWrite: boolean;
}) {
  const router = useRouter();

  const [configOpen, setConfigOpen] = useState(false);
  const [configForm, setConfigForm] = useState<PayrollSettings>(payrollConfig);
  const [configSaving, setConfigSaving] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [createStationId, setCreateStationId] = useState(stations[0]?.id ?? "");
  const [createPayeeId, setCreatePayeeId] = useState("");
  const [createPaymentMethod, setCreatePaymentMethod] = useState(payrollConfig.defaultPaymentMethod);
  const [createBankId, setCreateBankId] = useState("");
  const [createAmount, setCreateAmount] = useState("");
  const [createDescription, setCreateDescription] = useState("");
  const [createError, setCreateError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [openStation, setOpenStation] = useState(false);
  const [openPayee, setOpenPayee] = useState(false);
  const [openBank, setOpenBank] = useState(false);

  const allStaff = useMemo(() => {
    const map = new Map<string, PayrollUser & { stationName: string }>();
    for (const s of stations) {
      for (const u of s.staff) {
        if (!map.has(u.id)) {
          map.set(u.id, { ...u, stationName: s.name });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => personLabel(a).localeCompare(personLabel(b)));
  }, [stations]);

  const selectedStation = stations.find((s) => s.id === createStationId);
  const stationStaff = selectedStation?.staff ?? [];

  const upcoming = periods.find((p) => p.kind === "UPCOMING");
  const recentPeriods = periods.filter((p) => p.kind === "RECENT");
  const tableRows = useMemo(
    () => (upcoming ? [upcoming, ...recentPeriods] : recentPeriods),
    [upcoming, recentPeriods],
  );

  const [filter, setFilter] = useState<"all" | "UPCOMING" | "RECENT">("all");
  const visibleRows = filter === "all" ? tableRows : tableRows.filter((p) => p.kind === filter);

  const pendingTotal = tableRows.reduce((s, p) => s + p.pendingCount, 0);
  const disbursedTotal = tableRows.reduce((s, p) => s + p.totalDisbursed, 0);
  const coveredStaff = (upcoming ?? recentPeriods[0])?.staffTotal ?? 0;
  const summary = [
    {
      label: "Next payday",
      value:
        upcoming && upcoming.daysUntil !== null
          ? `${upcoming.daysUntil} day${upcoming.daysUntil === 1 ? "" : "s"}`
          : "—",
      hint: upcoming ? formatHumanReadableDate(upcoming.payDate) : "No upcoming cycle",
    },
    { label: "Staff on payroll", value: coveredStaff.toLocaleString(), hint: "In the current schedule" },
    { label: "Awaiting approval", value: pendingTotal.toLocaleString(), hint: "Across listed periods" },
    { label: "Disbursed", value: fmtMoney(disbursedTotal), hint: "Across listed periods" },
  ];

  const saveConfig = async () => {
    setConfigSaving(true);
    try {
      const res = await apiPatch<{ payroll: PayrollSettings }>("/api/tenant/payroll/config", configForm);
      if (res.error) {
        toast.error(res.error.message || "Could not save settings.");
        return;
      }
      toast.success("Payroll configuration saved.");
      setConfigOpen(false);
      router.refresh();
    } finally {
      setConfigSaving(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const amt = parseFloat(createAmount.replace(/,/g, ""));
    if (!createStationId || !createPayeeId || isNaN(amt) || amt <= 0 || !createDescription.trim()) {
      setCreateError("Complete all required fields.");
      return;
    }
    if (createPaymentMethod !== "CASH" && !createBankId) {
      setCreateError("Select a bank account.");
      return;
    }
    setIsSubmitting(true);
    try {
      const res = await apiPost("/api/tenant/payroll", {
        stationId: createStationId,
        payeeUserId: createPayeeId,
        paymentMethod: createPaymentMethod,
        amount: amt,
        description: createDescription.trim(),
        bankAccountId: createPaymentMethod === "CASH" ? null : createBankId,
      });
      if (res.error) {
        setCreateError(res.error.message || "Failed to record payroll.");
        return;
      }
      toast.success("Payroll recorded — pending approval.");
      setCreateOpen(false);
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  };

  const toggleIncludedUser = (userId: string, checked: boolean) => {
    setConfigForm((prev) => {
      const set = new Set(prev.includedUserIds);
      if (checked) set.add(userId);
      else set.delete(userId);
      return { ...prev, includedUserIds: Array.from(set) };
    });
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">Payroll</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">
            Pay periods for your station staff, who has been paid and what is still open.
          </p>
        </div>
        {canWrite && (
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              className="gap-2 rounded-full"
              onClick={() => {
                setConfigForm(payrollConfig);
                setConfigOpen(true);
              }}
            >
              <Settings className="size-4" />
              Configuration
            </Button>
            <Button className="gap-2 rounded-full" onClick={() => setCreateOpen(true)}>
              <Plus className="size-4" />
              Record payroll
            </Button>
          </div>
        )}
      </header>

      <div className="grid grid-cols-2 divide-x divide-y divide-border/60 overflow-hidden rounded-2xl border border-border/60 bg-card lg:grid-cols-4 lg:divide-y-0">
        {summary.map((item) => (
          <div key={item.label} className="p-4">
            <p className="text-xs text-muted-foreground">{item.label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{item.value}</p>
            <p className="mt-0.5 truncate text-xs text-muted-foreground">{item.hint}</p>
          </div>
        ))}
      </div>

      <TrackerShell
        title="Pay periods"
        count={visibleRows.length}
        total={tableRows.length}
        filters={
          <FilterPills
            value={filter}
            onChange={setFilter}
            options={[
              { value: "all", label: "All", count: tableRows.length },
              { value: "UPCOMING", label: "Upcoming", count: upcoming ? 1 : 0 },
              { value: "RECENT", label: "Recent", count: recentPeriods.length },
            ]}
          />
        }
      >
        {visibleRows.length === 0 ? (
          <p className="px-4 py-10 text-center text-sm text-muted-foreground">No pay periods to show.</p>
        ) : (
          <ul className="divide-y divide-border/50 px-2">
            {visibleRows.map((period) => {
              const visual = periodVisual(period);
              const paidShare = period.staffTotal > 0 ? period.paidCount / period.staffTotal : 0;
              const upcomingTone = period.kind === "UPCOMING" ? "bg-amber-500" : "bg-primary";
              return (
                <li key={period.id}>
                  <div className="grid items-center gap-x-6 gap-y-3 px-2 py-4 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_auto]">
                    {/* Period */}
                    <div className="flex min-w-0 items-center gap-3">
                      <CalendarAvatar date={period.payDate} tone={upcomingTone} />
                      <div className="flex min-w-0 flex-col gap-1.5">
                        <div className="flex min-w-0 flex-wrap items-center gap-2">
                          <Link
                            href={periodStaffHref(period)}
                            className="truncate text-sm font-semibold hover:underline"
                          >
                            {period.label}
                          </Link>
                          {periodKindBadge(period.kind)}
                        </div>
                        <span className="truncate text-sm text-muted-foreground">
                          Pay date {formatHumanReadableDate(period.payDate)}
                          {period.kind === "UPCOMING" && period.daysUntil !== null
                            ? ` · in ${period.daysUntil} day${period.daysUntil === 1 ? "" : "s"}`
                            : ""}
                        </span>
                      </div>
                    </div>

                    {/* Staff counts */}
                    <div className="flex flex-col gap-1.5">
                      <MetaLine icon={CheckCircle2} className="text-emerald-600 dark:text-emerald-400">
                        {period.paidCount} paid
                      </MetaLine>
                      <MetaLine icon={Clock}>{period.pendingCount} pending</MetaLine>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <MetaLine icon={Users}>{period.staffTotal} staff</MetaLine>
                      <MetaLine icon={CircleDashed} className="text-muted-foreground">
                        {period.notRecordedCount} not recorded
                      </MetaLine>
                    </div>

                    {/* Disbursed + progress */}
                    <div className="flex flex-col gap-2">
                      <MetaLine icon={Banknote} className="font-mono font-medium tabular-nums">
                        {fmtMoney(period.totalDisbursed)}
                      </MetaLine>
                      <PillMeter value={paidShare} className={visual.iconClass.includes("emerald") ? "bg-emerald-500" : "bg-primary"} />
                    </div>

                    <div className="flex items-center gap-1.5 md:justify-end">
                      <Button asChild variant="outline" size="icon" className="size-8 rounded-full">
                        <Link href={periodStaffHref(period)} aria-label="Open staff list">
                          <ArrowUpRight className="size-4" />
                        </Link>
                      </Button>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </TrackerShell>

      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <HugeiconsIcon icon={Settings02Icon} size={20} />
              Payroll configuration
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>When — frequency</Label>
              <Select
                value={configForm.frequency}
                onValueChange={(v) =>
                  setConfigForm((p) => ({ ...p, frequency: v as PayrollSettings["frequency"] }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="MONTHLY">Monthly</SelectItem>
                  <SelectItem value="BIWEEKLY">Biweekly</SelectItem>
                  <SelectItem value="WEEKLY">Weekly</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {configForm.frequency === "MONTHLY" && (
              <div className="space-y-1.5">
                <Label>When — day of month (1–28)</Label>
                <Input
                  type="number"
                  min={1}
                  max={28}
                  value={configForm.payDayOfMonth}
                  onChange={(e) =>
                    setConfigForm((p) => ({
                      ...p,
                      payDayOfMonth: Math.min(28, Math.max(1, Number(e.target.value) || 1)),
                    }))
                  }
                />
              </div>
            )}
            {(configForm.frequency === "WEEKLY" || configForm.frequency === "BIWEEKLY") && (
              <div className="space-y-1.5">
                <Label>When — weekday</Label>
                <Select
                  value={String(configForm.payWeekday)}
                  onValueChange={(v) => setConfigForm((p) => ({ ...p, payWeekday: Number(v) }))}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((name, i) => (
                      <SelectItem key={name} value={String(i)}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>How — default payment method</Label>
              <Select
                value={configForm.defaultPaymentMethod}
                onValueChange={(v) =>
                  setConfigForm((p) => ({
                    ...p,
                    defaultPaymentMethod: v as PayrollSettings["defaultPaymentMethod"],
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(PAYMENT_METHOD_MAP).map(([v, l]) => (
                    <SelectItem key={v} value={v}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Who is on payroll</Label>
              <Select
                value={configForm.who}
                onValueChange={(v) =>
                  setConfigForm((p) => ({ ...p, who: v as PayrollSettings["who"] }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL_STATION_STAFF">All station staff (active)</SelectItem>
                  <SelectItem value="SELECTED_USERS">Selected staff only</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {configForm.who === "SELECTED_USERS" && (
              <div className="rounded-xl border max-h-48 overflow-y-auto p-3 space-y-2">
                {allStaff.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No active staff on stations.</p>
                ) : (
                  allStaff.map((u) => (
                    <label key={u.id} className="flex items-center gap-2 text-sm cursor-pointer">
                      <Checkbox
                        checked={configForm.includedUserIds.includes(u.id)}
                        onCheckedChange={(c) => toggleIncludedUser(u.id, c === true)}
                      />
                      <span className="truncate">
                        {personLabel(u)}{" "}
                        <span className="text-muted-foreground">({u.stationName})</span>
                      </span>
                    </label>
                  ))
                )}
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfigOpen(false)}>
              Cancel
            </Button>
            <Button onClick={saveConfig} disabled={configSaving}>
              {configSaving ? <Loader2 className="size-4 animate-spin" /> : "Save configuration"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record payroll</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            {createError && (
              <p className="text-sm text-destructive bg-destructive/10 rounded-lg px-3 py-2">{createError}</p>
            )}
            <div className="space-y-1.5">
              <Label>Station *</Label>
              <Popover open={openStation} onOpenChange={setOpenStation}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between font-normal">
                    {selectedStation?.name || "Select station"}
                    <ChevronsUpDown className="size-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <Command>
                    <CommandList>
                      <CommandGroup>
                        {stations.map((s) => (
                          <CommandItem
                            key={s.id}
                            onSelect={() => {
                              setCreateStationId(s.id);
                              setCreatePayeeId("");
                              setOpenStation(false);
                            }}
                          >
                            {s.name} ({s.code})
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="space-y-1.5">
              <Label>Payee *</Label>
              <Popover open={openPayee} onOpenChange={setOpenPayee}>
                <PopoverTrigger asChild>
                  <Button variant="outline" className="w-full justify-between font-normal" disabled={!createStationId}>
                    {stationStaff.find((u) => u.id === createPayeeId)
                      ? personLabel(stationStaff.find((u) => u.id === createPayeeId)!)
                      : "Select staff"}
                    <ChevronsUpDown className="size-4 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <Command>
                    <CommandList>
                      <CommandGroup>
                        {stationStaff.map((u) => (
                          <CommandItem
                            key={u.id}
                            onSelect={() => {
                              setCreatePayeeId(u.id);
                              setOpenPayee(false);
                            }}
                          >
                            {personLabel(u)}
                          </CommandItem>
                        ))}
                      </CommandGroup>
                    </CommandList>
                  </Command>
                </PopoverContent>
              </Popover>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label>Amount *</Label>
                <FormattedNumberInput value={createAmount} onChange={(e) => setCreateAmount(e.target.value)} prefixText="₦" />
              </div>
              <div className="space-y-1.5">
                <Label>Method *</Label>
                <Select
                  value={createPaymentMethod}
                  onValueChange={(v) =>
                    setCreatePaymentMethod(v as PayrollSettings["defaultPaymentMethod"])
                  }
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(PAYMENT_METHOD_MAP).map(([v, l]) => (
                      <SelectItem key={v} value={v}>
                        {l}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {createPaymentMethod !== "CASH" && (
              <div className="space-y-1.5">
                <Label>Bank account *</Label>
                <Popover open={openBank} onOpenChange={setOpenBank}>
                  <PopoverTrigger asChild>
                    <Button variant="outline" className="w-full justify-between font-normal">
                      {bankAccounts.find((b) => b.id === createBankId)?.bankName || "Select account"}
                      <ChevronsUpDown className="size-4 opacity-50" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                    <Command>
                      <CommandList>
                        <CommandGroup>
                          {bankAccounts.map((b) => (
                            <CommandItem
                              key={b.id}
                              onSelect={() => {
                                setCreateBankId(b.id);
                                setOpenBank(false);
                              }}
                            >
                              {b.bankName} · {b.accountNumber}
                            </CommandItem>
                          ))}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Note *</Label>
              <Textarea value={createDescription} onChange={(e) => setCreateDescription(e.target.value)} rows={3} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : "Save as pending"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}