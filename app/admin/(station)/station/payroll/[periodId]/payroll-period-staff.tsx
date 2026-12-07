"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ColumnDef } from "@tanstack/react-table";
import { ChevronsUpDown, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/shell";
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
import { DataTable } from "@/components/data-table";
import { FormattedNumberInput } from "@/components/ui/formatted-number-input";
import { Badge } from "@/components/ui/badge";
import { apiPost } from "@/lib/client/api";
import { formatHumanReadableDate } from "@/lib/utils";
import type { PayrollSettings } from "@/lib/payroll/settings";
import type { PayrollPeriodRow, PayrollPeriodStaffRow } from "@/lib/payroll/periods";
import {
  PAYMENT_METHOD_MAP,
  PayrollStaffStatusAvatar,
  fmtMoney,
  personLabel,
  staffStatusBadge,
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

  const columns: ColumnDef<PayrollPeriodStaffRow>[] = useMemo(
    () => [
      {
        id: "name",
        header: "Staff",
        accessorFn: (row) => personLabel(row),
        cell: ({ row }) => (
          <div className="flex items-center gap-3 min-w-0">
            <PayrollStaffStatusAvatar status={row.original.status} />
            <div className="min-w-0">
              <p className="font-medium truncate">{personLabel(row.original)}</p>
              <p className="text-xs text-muted-foreground truncate">
                {row.original.stationName} ({row.original.stationCode})
              </p>
            </div>
          </div>
        ),
      },
      {
        accessorKey: "status",
        header: "Status",
        cell: ({ row }) => staffStatusBadge(row.original.status),
      },
      {
        id: "amount",
        header: () => <div className="text-right">Amount</div>,
        cell: ({ row }) => (
          <div className="text-right font-mono text-sm font-semibold">
            {row.original.status === "NOT_RECORDED" ? "—" : fmtMoney(row.original.amount)}
          </div>
        ),
      },
      ...(canWrite
        ? [
            {
              id: "actions",
              header: "",
              cell: ({ row }: { row: { original: PayrollPeriodStaffRow } }) => {
                const member = row.original;
                if (member.status === "NOT_RECORDED") {
                  return (
                    <Button size="sm" variant="outline" onClick={() => openCreateForStaff(member)}>
                      Record
                    </Button>
                  );
                }
                if (member.status === "PENDING" && member.expenseId) {
                  return (
                    <div className="flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="destructive"
                        disabled={approvingId === member.expenseId}
                        onClick={() => handleApprove(member.expenseId!, "REJECTED")}
                      >
                        Reject
                      </Button>
                      <Button
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700"
                        disabled={approvingId === member.expenseId}
                        onClick={() => handleApprove(member.expenseId!, "APPROVED")}
                      >
                        Approve
                      </Button>
                    </div>
                  );
                }
                return null;
              },
            } satisfies ColumnDef<PayrollPeriodStaffRow>,
          ]
        : []),
    ],
    [approvingId, canWrite, period.label, payrollConfig.defaultPaymentMethod],
  );

  return (
    <div className="space-y-6">
      <PageHeader title={`${period.label} — staff`} backHref="/admin/station/payroll" />
      <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground -mt-2">
        Pay date {formatHumanReadableDate(period.payDate)}
        {period.kind === "UPCOMING" && period.daysUntil !== null && (
          <Badge variant="outline" className="font-mono">
            {period.daysUntil} day{period.daysUntil === 1 ? "" : "s"} away
          </Badge>
        )}
        <span>
          {period.paidCount} paid · {period.pendingCount} pending · {period.notRecordedCount} open
        </span>
      </p>

      {period.staff.length === 0 ? (
        <p className="text-sm text-muted-foreground py-12 text-center rounded-xl border border-dashed">
          No staff match your payroll configuration.{" "}
          <Link href="/admin/station/payroll" className="text-primary underline-offset-4 hover:underline">
            Adjust configuration
          </Link>{" "}
          on the payroll page.
        </p>
      ) : (
        <DataTable
          columns={columns}
          data={period.staff}
          title="Staff"
          description="Record salary expenses and approve pending payroll for this period."
          filterColumnId="name"
          searchPlaceholder="Search staff…"
        />
      )}

      {canWrite && (
        <div className="flex justify-end">
          <Button className="gap-2" variant="outline" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" />
            Record payroll
          </Button>
        </div>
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