"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { HugeiconsIcon } from "@hugeicons/react";
import { Wallet01Icon, Settings02Icon, Calendar03Icon } from "@hugeicons/core-free-icons";
import {
  Check,
  ChevronsUpDown,
  Loader2,
  Plus,
  Settings,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { DataTable } from "@/components/data-table";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { apiPatch, apiPost } from "@/lib/client/api";
import { formatHumanReadableDate } from "@/lib/utils";
import type { PayrollSettings } from "@/lib/payroll/settings";
import type { PayrollPeriodRow } from "@/lib/payroll/periods";
import {
  PAYMENT_METHOD_MAP,
  PayrollPeriodAvatar,
  fmtMoney,
  periodKindBadge,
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

  const columns: ColumnDef<PayrollPeriodRow>[] = [
    {
      accessorKey: "label",
      header: "Period",
      cell: ({ row }) => (
        <div className="flex items-center gap-3 min-w-0">
          <PayrollPeriodAvatar period={row.original} />
          <div className="min-w-0">
            <p className="font-medium">{row.original.label}</p>
            <p className="text-xs text-muted-foreground">
              Pay date {formatHumanReadableDate(row.original.payDate)}
            </p>
          </div>
        </div>
      ),
    },
    {
      accessorKey: "kind",
      header: "Type",
      cell: ({ row }) => periodKindBadge(row.original.kind),
    },
    {
      id: "daysUntil",
      header: "Countdown",
      cell: ({ row }) =>
        row.original.kind === "UPCOMING" && row.original.daysUntil !== null ? (
          <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
            {row.original.daysUntil} day{row.original.daysUntil === 1 ? "" : "s"}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "staff",
      header: "Staff",
      cell: ({ row }) => (
        <div className="text-sm">
          <span className="font-medium">{row.original.paidCount}</span>
          <span className="text-muted-foreground"> paid · </span>
          <span className="font-medium">{row.original.pendingCount}</span>
          <span className="text-muted-foreground"> pending · </span>
          <span className="font-medium">{row.original.notRecordedCount}</span>
          <span className="text-muted-foreground"> open</span>
        </div>
      ),
    },
    {
      accessorKey: "totalDisbursed",
      header: () => <div className="text-right">Disbursed</div>,
      cell: ({ row }) => (
        <div className="text-right font-mono font-semibold">
          {fmtMoney(row.original.totalDisbursed)}
        </div>
      ),
    },
    {
      id: "action",
      header: "",
      cell: ({ row }) => (
        <Button variant="outline" size="sm" className="gap-1.5" asChild>
          <Link href={periodStaffHref(row.original)} onClick={(e) => e.stopPropagation()}>
            <Users className="size-3.5" />
            Staff list
          </Link>
        </Button>
      ),
    },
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
      <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 bg-gradient-to-br from-indigo-500/15 via-background to-emerald-500/10 p-6 md:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-background/90 text-indigo-600 shadow-sm ring-1 ring-indigo-500/25">
              <HugeiconsIcon icon={Wallet01Icon} size={24} strokeWidth={2} />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight">Payroll</h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-xl">
                One upcoming cycle with a day countdown, recent periods, and staff lists driven by your schedule
                configuration.
              </p>
              {upcoming && (
                <Badge variant="outline" className="mt-3 font-normal gap-1">
                  <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={2} />
                  Next pay in {upcoming.daysUntil} day{upcoming.daysUntil === 1 ? "" : "s"}
                </Badge>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {canWrite && (
              <>
                <Button variant="outline" className="gap-2" onClick={() => { setConfigForm(payrollConfig); setConfigOpen(true); }}>
                  <Settings className="size-4" />
                  Configuration
                </Button>
                <Button className="gap-2" onClick={() => setCreateOpen(true)}>
                  <Plus className="size-4" />
                  Record payroll
                </Button>
              </>
            )}
          </div>
        </div>
      </div>

      <DataTable
        columns={columns}
        data={tableRows}
        title="Payroll schedule"
        description="Open a period to see who is paid, pending, or not yet recorded."
        filterColumnId="label"
        searchPlaceholder="Search period…"
        rowHref={(row) => periodStaffHref(row)}
      />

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