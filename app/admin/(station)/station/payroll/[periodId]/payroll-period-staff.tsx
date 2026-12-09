"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Banknote, Building2, ChevronsUpDown, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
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
import { apiPost } from "@/lib/client/api";
import { formatHumanReadableDate } from "@/lib/utils";
import type { PayrollSettings } from "@/lib/payroll/settings";
import type { PayrollPeriodRow, PayrollPeriodStaffRow } from "@/lib/payroll/periods";
import {
  BoxIcon,
  CalendarAvatar,
  FilterPills,
  MetaLine,
  PAYMENT_METHOD_MAP,
  PillMeter,
  TrackerShell,
  fmtMoney,
  personLabel,
  staffStatusBadge,
  staffVisual,
} from "../payroll-shared";

type StationWithStaff = {
  id: string;
  name: string;
  code: string;
  staff: {
    id: string;
    email: string;
    firstName: string | null;
    lastName: string | null;
  }[];
};

export function PayrollPeriodStaff({
  period,
  payrollConfig,
  stations,
  bankAccounts,
  canWrite,
}: {
  period: PayrollPeriodRow;
  payrollConfig: PayrollSettings;
  stations: StationWithStaff[];
  bankAccounts: { id: string; bankName: string; accountName: string; accountNumber: string }[];
  canWrite: boolean;
}) {
  const router = useRouter();
  const [approvingId, setApprovingId] = useState<string | null>(null);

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

  const selectedStation = stations.find((s) => s.id === createStationId);
  const stationStaff = selectedStation?.staff ?? [];

  const openCreateForStaff = (staff: PayrollPeriodStaffRow) => {
    setCreateStationId(staff.stationId);
    setCreatePayeeId(staff.userId);
    setCreatePaymentMethod(payrollConfig.defaultPaymentMethod);
    setCreateDescription(`Salary — ${period.label}`);
    setCreateError(null);
    setCreateOpen(true);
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

  const handleApprove = async (expenseId: string, status: "APPROVED" | "REJECTED") => {
    setApprovingId(expenseId);
    try {
      const res = await apiPost(`/api/tenant/expenses/${expenseId}/approve`, { status });
      if (res.error) {
        toast.error(res.error.message || "Action failed.");
        return;
      }
      toast.success(status === "APPROVED" ? "Payroll approved." : "Payroll rejected.");
      router.refresh();
    } finally {
      setApprovingId(null);
    }
  };

  const byStation = useMemo(() => {
    const map = new Map<string, { name: string; code: string; paid: number; total: number }>();
    for (const m of period.staff) {
      const cur = map.get(m.stationId) ?? { name: m.stationName, code: m.stationCode, paid: 0, total: 0 };
      cur.total += 1;
      if (m.status === "APPROVED") cur.paid += 1;
      map.set(m.stationId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [period.staff]);

  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | PayrollPeriodStaffRow["status"]>("all");
  const q = query.trim().toLowerCase();
  const staffRows = period.staff
    .filter((m) => filter === "all" || m.status === filter)
    .filter((m) => !q || `${personLabel(m)} ${m.email} ${m.stationName}`.toLowerCase().includes(q));
  const countOf = (st: PayrollPeriodStaffRow["status"]) => period.staff.filter((m) => m.status === st).length;

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex items-center gap-4">
          <CalendarAvatar date={period.payDate} tone={period.kind === "UPCOMING" ? "bg-amber-500" : "bg-primary"} />
          <div>
            <Link
              href="/admin/station/payroll"
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              ← All pay periods
            </Link>
            <h1 className="text-2xl font-semibold tracking-tight">{period.label}</h1>
            <p className="mt-0.5 text-sm text-muted-foreground">
              Pay date {formatHumanReadableDate(period.payDate)}
              {period.kind === "UPCOMING" && period.daysUntil !== null
                ? ` · in ${period.daysUntil} day${period.daysUntil === 1 ? "" : "s"}`
                : ""}
            </p>
          </div>
        </div>
        {canWrite && (
          <Button className="gap-2 rounded-full" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            Record payroll
          </Button>
        )}
      </header>

      <div className="grid items-stretch gap-4 lg:grid-cols-5">
        {/* Progress */}
        <section className="rounded-2xl border border-border/60 bg-card p-5 lg:col-span-3">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs text-muted-foreground">Disbursed this period</p>
              <p className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">
                {fmtMoney(period.totalDisbursed)}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs text-muted-foreground">Staff paid</p>
              <p className="mt-1 text-xl font-semibold tabular-nums">
                {period.paidCount}
                <span className="text-sm font-normal text-muted-foreground"> / {period.staffTotal}</span>
              </p>
            </div>
          </div>

          <div className="mt-5 flex h-2.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted">
            {[
              { n: period.paidCount, c: "bg-emerald-500" },
              { n: period.pendingCount, c: "bg-amber-500" },
              { n: period.notRecordedCount, c: "bg-muted-foreground/30" },
            ]
              .filter((seg) => seg.n > 0)
              .map((seg) => (
                <span key={seg.c} className={`${seg.c} rounded-full`} style={{ flex: seg.n }} />
              ))}
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
            {[
              { label: "Paid", n: period.paidCount, dot: "bg-emerald-500" },
              { label: "Pending approval", n: period.pendingCount, dot: "bg-amber-500" },
              { label: "Not recorded", n: period.notRecordedCount, dot: "bg-muted-foreground/40" },
            ].map((item) => (
              <div key={item.label}>
                <dt className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <span className={`size-2 rounded-full ${item.dot}`} />
                  {item.label}
                </dt>
                <dd className="mt-0.5 text-lg font-semibold tabular-nums">{item.n}</dd>
              </div>
            ))}
          </dl>
        </section>

        {/* By station */}
        <section className="rounded-2xl border border-border/60 bg-card p-5 lg:col-span-2">
          <p className="text-sm font-medium">By station</p>
          {byStation.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No staff in this period.</p>
          ) : (
            <ul className="mt-3 space-y-3.5">
              {byStation.map((st) => (
                <li key={st.code} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="flex min-w-0 items-center gap-2">
                      <Building2 className="size-4 shrink-0 text-muted-foreground" />
                      <span className="truncate font-medium">{st.name}</span>
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                      {st.paid} / {st.total} paid
                    </span>
                  </div>
                  <PillMeter value={st.total ? st.paid / st.total : 0} className="bg-emerald-500" />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {period.staff.length === 0 ? (
        <p className="py-12 text-center text-sm text-muted-foreground rounded-xl border border-dashed">
          No staff match your payroll configuration.{" "}
          <Link href="/admin/station/payroll" className="text-primary underline-offset-4 hover:underline">
            Adjust configuration
          </Link>{" "}
          on the payroll page.
        </p>
      ) : (
        <TrackerShell
          title="Staff"
          count={staffRows.length}
          total={period.staff.length}
          filters={
            <>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search staff…"
                aria-label="Search staff"
                className="h-8 w-44 rounded-full border border-border bg-background px-3 text-xs outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              />
            <FilterPills
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "All", count: period.staff.length },
                { value: "APPROVED", label: "Paid", count: countOf("APPROVED") },
                { value: "PENDING", label: "Pending", count: countOf("PENDING") },
                { value: "NOT_RECORDED", label: "Not recorded", count: countOf("NOT_RECORDED") },
              ]}
            />
            </>
          }
        >
          {staffRows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">No staff in this view.</p>
          ) : (
            <ul className="divide-y divide-border/50 px-2">
              {staffRows.map((member) => {
                const visual = staffVisual(member.status);
                return (
                  <li key={`${member.userId}-${member.stationId}`}>
                    <div className="grid items-center gap-x-6 gap-y-3 px-2 py-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto]">
                      <div className="flex min-w-0 items-center gap-3">
                        <BoxIcon icon={visual.icon} iconClass={visual.iconClass} />
                        <div className="flex min-w-0 flex-col gap-1.5">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span className="truncate text-sm font-semibold">{personLabel(member)}</span>
                            {staffStatusBadge(member.status)}
                          </div>
                          <span className="truncate text-sm text-muted-foreground">{member.email}</span>
                        </div>
                      </div>
                      <MetaLine icon={Building2}>
                        {member.stationName}{" "}
                        <span className="text-muted-foreground">({member.stationCode})</span>
                      </MetaLine>
                      <MetaLine icon={Banknote} className="font-mono font-medium tabular-nums">
                        {member.status === "NOT_RECORDED" ? (
                          <span className="font-sans font-normal text-muted-foreground">Not recorded</span>
                        ) : (
                          fmtMoney(member.amount)
                        )}
                      </MetaLine>
                      <div className="flex items-center gap-2 md:justify-end">
                        {canWrite && member.status === "NOT_RECORDED" ? (
                          <Button size="sm" variant="outline" className="rounded-full" onClick={() => openCreateForStaff(member)}>
                            Record
                          </Button>
                        ) : null}
                        {canWrite && member.status === "PENDING" && member.expenseId ? (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="rounded-full text-destructive"
                              disabled={approvingId === member.expenseId}
                              onClick={() => handleApprove(member.expenseId!, "REJECTED")}
                            >
                              Reject
                            </Button>
                            <Button
                              size="sm"
                              className="rounded-full bg-emerald-600 hover:bg-emerald-700"
                              disabled={approvingId === member.expenseId}
                              onClick={() => handleApprove(member.expenseId!, "APPROVED")}
                            >
                              Approve
                            </Button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </TrackerShell>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-lg max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record payroll — {period.label}</DialogTitle>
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
                  <Button
                    variant="outline"
                    className="w-full justify-between font-normal"
                    disabled={!createStationId}
                  >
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
                <FormattedNumberInput
                  value={createAmount}
                  onChange={(e) => setCreateAmount(e.target.value)}
                  prefixText="₦"
                />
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