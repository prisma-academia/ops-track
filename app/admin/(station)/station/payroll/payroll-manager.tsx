"use client";

import { useState, useEffect } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { HugeiconsIcon } from "@hugeicons/react";
import { Wallet01Icon, Calendar03Icon, CheckmarkCircle02Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import {
  Check,
  ChevronsUpDown,
  Eye,
  Loader2,
  Plus,
  User,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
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
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { DataTable } from "@/components/data-table";
import { DataTableFilterDrawer } from "@/components/data-table-filter-drawer";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { TableInsightCards, type TableInsightStat } from "@/components/tables";
import { usePaginatedQuery } from "@/hooks/use-paginated-query";
import { apiPost } from "@/lib/client/api";
import { cn, formatHumanReadableDate } from "@/lib/utils";

type PayrollUser = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

type PayrollStation = { id: string; name: string; code: string };

type PayrollRow = {
  id: string;
  stationId: string;
  amount: number;
  description: string;
  paymentMethod: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  createdAt: string;
  station: PayrollStation;
  payeeUser: PayrollUser | null;
  recordedBy: PayrollUser | null;
  approvedBy: PayrollUser | null;
  bankAccount: { bankName: string; accountNumber: string } | null;
};

type StationWithStaff = PayrollStation & { staff: PayrollUser[] };

type DueRow = {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  stationId: string;
  stationName: string;
  stationCode: string;
};

const PAYMENT_METHOD_MAP: Record<string, string> = {
  CASH: "Cash",
  POS: "POS",
  BANK_TRANSFER: "Bank Transfer",
  CHEQUE: "Cheque",
  DEPOSIT: "Deposit",
};

function personLabel(user: PayrollUser | null | undefined) {
  if (!user) return "—";
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || user.email;
}

function fmtMoney(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function statusBadge(status: PayrollRow["status"]) {
  switch (status) {
    case "APPROVED":
      return (
        <Badge variant="outline" className="bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-400">
          Paid
        </Badge>
      );
    case "REJECTED":
      return (
        <Badge variant="outline" className="bg-rose-50 text-rose-700 border-rose-200">
          Rejected
        </Badge>
      );
    default:
      return (
        <Badge variant="outline" className="bg-amber-50 text-amber-700 border-amber-200">
          Pending
        </Badge>
      );
  }
}

export function PayrollManager({
  initialRows,
  initialMeta,
  upcoming,
  recent,
  dueThisMonth,
  stations,
  bankAccounts,
  insightStats,
  pendingCount,
  paidThisMonthCount,
  monthLabel,
  canWrite,
}: {
  initialRows: PayrollRow[];
  initialMeta: Record<string, unknown>;
  upcoming: PayrollRow[];
  recent: PayrollRow[];
  dueThisMonth: DueRow[];
  stations: StationWithStaff[];
  bankAccounts: { id: string; bankName: string; accountName: string; accountNumber: string }[];
  insightStats: TableInsightStat[];
  pendingCount: number;
  paidThisMonthCount: number;
  monthLabel: string;
  canWrite: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const appliedFilters: Record<string, string> = {};
  if (searchParams.has("stationId")) appliedFilters.stationId = searchParams.get("stationId")!;
  if (searchParams.has("status")) appliedFilters.status = searchParams.get("status")!;

  const { data: rows, meta, isLoading, setPage, setPageSize, setInitialData } = usePaginatedQuery<PayrollRow>({
    baseUrl: "/api/tenant/payroll",
    syncWithUrl: true,
    additionalParams: appliedFilters,
  });

  useEffect(() => {
    setInitialData(initialRows, initialMeta);
  }, [initialRows, initialMeta, setInitialData]);

  const [activeDialog, setActiveDialog] = useState<"create" | "details" | null>(null);
  const [selected, setSelected] = useState<PayrollRow | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  const [createStationId, setCreateStationId] = useState(stations[0]?.id ?? "");
  const [createPayeeId, setCreatePayeeId] = useState("");
  const [createPaymentMethod, setCreatePaymentMethod] = useState("BANK_TRANSFER");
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

  const openCreate = (prefill?: { stationId: string; payeeUserId: string }) => {
    setCreateError(null);
    if (prefill) {
      setCreateStationId(prefill.stationId);
      setCreatePayeeId(prefill.payeeUserId);
    }
    setActiveDialog("create");
  };

  const closeDialog = () => {
    setActiveDialog(null);
    setSelected(null);
    setCreateError(null);
    setCreateAmount("");
    setCreateDescription("");
    setCreatePayeeId("");
    setCreateBankId("");
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);
    const amt = parseFloat(createAmount.replace(/,/g, ""));
    if (!createStationId || !createPayeeId) {
      setCreateError("Station and payee are required.");
      return;
    }
    if (isNaN(amt) || amt <= 0) {
      setCreateError("Enter a valid amount.");
      return;
    }
    if (!createDescription.trim()) {
      setCreateError("Add a short note (e.g. March salary).");
      return;
    }
    if (createPaymentMethod !== "CASH" && !createBankId) {
      setCreateError("Select a bank account for this payment method.");
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await apiPost<PayrollRow>("/api/tenant/payroll", {
        stationId: createStationId,
        payeeUserId: createPayeeId,
        paymentMethod: createPaymentMethod,
        amount: amt,
        description: createDescription.trim(),
        bankAccountId: createPaymentMethod === "CASH" ? null : createBankId,
      });
      if (res.error) {
        setCreateError(res.error.message || "Could not record payroll.");
        return;
      }
      toast.success("Payroll recorded — pending approval.");
      closeDialog();
      router.refresh();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleApprove = async (id: string, status: "APPROVED" | "REJECTED") => {
    setApprovingId(id);
    try {
      const res = await apiPost(`/api/tenant/expenses/${id}/approve`, { status });
      if (res.error) {
        toast.error(res.error.message || "Action failed.");
        return;
      }
      toast.success(status === "APPROVED" ? "Payroll approved and paid out." : "Payroll rejected.");
      closeDialog();
      router.refresh();
    } finally {
      setApprovingId(null);
    }
  };

  const columns: ColumnDef<PayrollRow>[] = [
    {
      id: "payee",
      header: "Payee",
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <div className="size-9 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
            <User className="size-4 text-primary" />
          </div>
          <div className="min-w-0">
            <p className="font-medium truncate">{personLabel(row.original.payeeUser)}</p>
            <p className="text-xs text-muted-foreground truncate">{row.original.payeeUser?.email}</p>
          </div>
        </div>
      ),
    },
    {
      id: "station",
      header: "Station",
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.station?.name}</p>
          <p className="text-xs text-muted-foreground font-mono">{row.original.station?.code}</p>
        </div>
      ),
    },
    {
      accessorKey: "amount",
      header: () => <div className="text-right">Amount</div>,
      cell: ({ row }) => (
        <div className="text-right font-mono font-semibold">{fmtMoney(Number(row.original.amount))}</div>
      ),
    },
    {
      accessorKey: "paymentMethod",
      header: "Method",
      cell: ({ row }) => (
        <Badge variant="outline">
          {PAYMENT_METHOD_MAP[row.original.paymentMethod] || row.original.paymentMethod}
        </Badge>
      ),
    },
    {
      accessorKey: "status",
      header: "Status",
      cell: ({ row }) => statusBadge(row.original.status),
    },
    {
      accessorKey: "createdAt",
      header: "Recorded",
      cell: ({ row }) => (
        <span className="text-sm text-muted-foreground">
          {formatHumanReadableDate(row.original.createdAt)}
        </span>
      ),
    },
    {
      id: "actions",
      header: () => <div className="text-center">Action</div>,
      cell: ({ row }) => (
        <div className="flex justify-center" onClick={(e) => e.stopPropagation()}>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full h-8"
            onClick={() => {
              setSelected(row.original);
              setActiveDialog("details");
            }}
          >
            <Eye className="size-3.5 mr-1" />
            View
          </Button>
        </div>
      ),
    },
  ];

  const current = selected
    ? rows.find((r) => r.id === selected.id) || selected
    : null;

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl border border-indigo-500/20 bg-gradient-to-br from-indigo-500/15 via-background to-emerald-500/10 p-6 md:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="flex items-start gap-4">
            <span className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-background/90 text-indigo-600 shadow-sm ring-1 ring-indigo-500/25">
              <HugeiconsIcon icon={Wallet01Icon} size={24} strokeWidth={2} />
            </span>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-foreground">Payroll</h1>
              <p className="text-sm text-muted-foreground mt-1 max-w-xl">
                Plan station salary payouts, track pending approvals, and review what was paid — without mixing
                payroll into general expenses.
              </p>
              <div className="flex flex-wrap gap-2 mt-3">
                <Badge variant="secondary" className="font-normal gap-1">
                  <HugeiconsIcon icon={Calendar03Icon} size={14} strokeWidth={2} />
                  {monthLabel}
                </Badge>
                <Badge variant="outline" className="font-normal">
                  {paidThisMonthCount} paid · {pendingCount} pending
                </Badge>
              </div>
            </div>
          </div>
          {canWrite && (
            <Button size="lg" className="shrink-0 gap-2 shadow-sm" onClick={() => openCreate()}>
              <Plus className="size-4" />
              Record payroll
            </Button>
          )}
        </div>
      </div>

      <TableInsightCards stats={insightStats} breakdownTitle="Payroll overview" />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="rounded-2xl border-amber-500/15 lg:col-span-1">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <HugeiconsIcon icon={Clock01Icon} size={18} className="text-amber-600" strokeWidth={2} />
              <CardTitle className="text-base">Upcoming</CardTitle>
            </div>
            <CardDescription>Pending approval before funds leave the account.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {upcoming.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No pending payroll right now.</p>
            ) : (
              upcoming.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="w-full text-left rounded-xl border border-border/60 p-3 hover:bg-muted/40 transition-colors"
                  onClick={() => {
                    setSelected(item);
                    setActiveDialog("details");
                  }}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm truncate">{personLabel(item.payeeUser)}</span>
                    <span className="font-mono text-sm font-semibold shrink-0">
                      {fmtMoney(Number(item.amount))}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 truncate">
                    {item.station?.name} · {formatHumanReadableDate(item.createdAt)}
                  </p>
                </button>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-emerald-500/15 lg:col-span-1">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2">
              <HugeiconsIcon icon={CheckmarkCircle02Icon} size={18} className="text-emerald-600" strokeWidth={2} />
              <CardTitle className="text-base">Recent payments</CardTitle>
            </div>
            <CardDescription>Latest approved salary disbursements.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {recent.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">No approved payroll yet.</p>
            ) : (
              recent.map((item) => (
                <div
                  key={item.id}
                  className="rounded-xl border border-border/40 bg-muted/20 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-sm truncate">{personLabel(item.payeeUser)}</span>
                    <span className="font-mono text-sm text-emerald-700 dark:text-emerald-400 font-semibold">
                      {fmtMoney(Number(item.amount))}
                    </span>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {item.station?.name} · {formatHumanReadableDate(item.createdAt)}
                  </p>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card className="rounded-2xl border-indigo-500/15 lg:col-span-1">
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Due this month</CardTitle>
            <CardDescription>
              Staff on station rosters with no payroll logged for {monthLabel}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 max-h-72 overflow-y-auto pr-1">
            {dueThisMonth.length === 0 ? (
              <p className="text-sm text-muted-foreground py-6 text-center">Everyone on roster is covered.</p>
            ) : (
              dueThisMonth.slice(0, 12).map((d) => (
                <div
                  key={`${d.stationId}-${d.userId}`}
                  className="flex items-center justify-between gap-2 rounded-xl border border-dashed border-indigo-500/25 p-3"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {[d.firstName, d.lastName].filter(Boolean).join(" ") || d.email}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {d.stationName} ({d.stationCode})
                    </p>
                  </div>
                  {canWrite && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0 h-8 gap-1 text-indigo-600"
                      onClick={() =>
                        openCreate({ stationId: d.stationId, payeeUserId: d.userId })
                      }
                    >
                      Record
                      <ArrowRight className="size-3" />
                    </Button>
                  )}
                </div>
              ))
            )}
            {dueThisMonth.length > 12 && (
              <p className="text-xs text-center text-muted-foreground pt-1">
                +{dueThisMonth.length - 12} more staff
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      <DataTable
        columns={columns}
        data={rows}
        isLoading={isLoading}
        serverPagination={{
          ...meta,
          onPageChange: setPage,
          onPageSizeChange: setPageSize,
        }}
        title="Payroll register"
        description="Full history of salary entries across your organization."
        filterColumnId="payee"
        searchPlaceholder="Search payee or station…"
        headerAction={
          canWrite ? (
            <Button onClick={() => openCreate()} className="gap-2">
              <Plus className="h-4 w-4" />
              Record payroll
            </Button>
          ) : undefined
        }
        filterNode={
          <DataTableFilterDrawer
            filters={[
              {
                type: "combobox",
                paramName: "stationId",
                label: "Station",
                options: stations.map((s) => ({ value: s.id, label: s.name })),
              },
              {
                type: "select",
                paramName: "status",
                label: "Status",
                options: [
                  { value: "ALL", label: "All" },
                  { value: "PENDING", label: "Pending" },
                  { value: "APPROVED", label: "Paid" },
                  { value: "REJECTED", label: "Rejected" },
                ],
              },
            ]}
          />
        }
      />

      {activeDialog === "create" && (
        <Dialog open onOpenChange={closeDialog}>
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
                      <CommandInput placeholder="Search…" />
                      <CommandList>
                        <CommandGroup>
                          {stations.map((s) => (
                            <CommandItem
                              key={s.id}
                              value={`${s.name} ${s.code}`}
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
                      disabled={!createStationId || stationStaff.length === 0}
                    >
                      {stationStaff.find((u) => u.id === createPayeeId)
                        ? personLabel(stationStaff.find((u) => u.id === createPayeeId))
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
                  <Select value={createPaymentMethod} onValueChange={setCreatePaymentMethod}>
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
                <Textarea
                  value={createDescription}
                  onChange={(e) => setCreateDescription(e.target.value)}
                  placeholder="e.g. Salary for March 2026"
                  rows={3}
                />
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={closeDialog}>
                  Cancel
                </Button>
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? <Loader2 className="size-4 animate-spin" /> : "Save as pending"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {activeDialog === "details" && current && (
        <Dialog open onOpenChange={closeDialog}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Payroll details</DialogTitle>
            </DialogHeader>
            <div className="space-y-4">
              <div className="rounded-2xl bg-muted/30 border p-4 space-y-3">
                <div className="flex justify-between items-start gap-2">
                  <div>
                    <p className="text-xs text-muted-foreground">Payee</p>
                    <p className="font-semibold">{personLabel(current.payeeUser)}</p>
                  </div>
                  {statusBadge(current.status)}
                </div>
                <div className="grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-muted-foreground">Station</p>
                    <p className="font-medium">{current.station?.name}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Amount</p>
                    <p className="font-mono font-bold">{fmtMoney(Number(current.amount))}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Method</p>
                    <p>{PAYMENT_METHOD_MAP[current.paymentMethod]}</p>
                  </div>
                  <div>
                    <p className="text-xs text-muted-foreground">Recorded</p>
                    <p>{formatHumanReadableDate(current.createdAt)}</p>
                  </div>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Note</p>
                  <p className="text-sm mt-0.5">{current.description}</p>
                </div>
              </div>
            </div>
            <DialogFooter className="gap-2 sm:justify-between">
              {canWrite && current.status === "PENDING" && (
                <div className="flex gap-2">
                  <Button
                    variant="destructive"
                    size="sm"
                    disabled={approvingId === current.id}
                    onClick={() => handleApprove(current.id, "REJECTED")}
                  >
                    Reject
                  </Button>
                  <Button
                    size="sm"
                    className="bg-emerald-600 hover:bg-emerald-700"
                    disabled={approvingId === current.id}
                    onClick={() => handleApprove(current.id, "APPROVED")}
                  >
                    Approve & pay
                  </Button>
                </div>
              )}
              <Button variant="outline" onClick={closeDialog}>
                Close
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}