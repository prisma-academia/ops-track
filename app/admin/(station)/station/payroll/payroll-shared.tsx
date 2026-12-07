"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import {
  Appointment01Icon,
  CalendarBlock01Icon,
  CalendarClockIcon,
} from "@hugeicons/core-free-icons";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { PayrollPeriodStaffRow } from "@/lib/payroll/periods";
import type { PayrollPeriodRow } from "@/lib/payroll/periods";

export function personLabel(user: {
  firstName?: string | null;
  lastName?: string | null;
  email: string;
}) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || user.email;
}

export function fmtMoney(n: number) {
  return `₦${n.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

type StaffStatusKey = PayrollPeriodStaffRow["status"];

const STAFF_STATUS_VISUAL: Record<
  StaffStatusKey,
  {
    label: string;
    icon: typeof Appointment01Icon;
    iconClass: string;
    avatarClass: string;
  }
> = {
  APPROVED: {
    label: "Paid",
    icon: Appointment01Icon,
    iconClass: "text-emerald-600 dark:text-emerald-400",
    avatarClass: "bg-emerald-500/10",
  },
  PENDING: {
    label: "Pending",
    icon: CalendarClockIcon,
    iconClass: "text-amber-600 dark:text-amber-400",
    avatarClass: "bg-amber-500/10",
  },
  NOT_RECORDED: {
    label: "Not recorded",
    icon: CalendarBlock01Icon,
    iconClass: "text-indigo-600 dark:text-indigo-400",
    avatarClass: "bg-indigo-500/10",
  },
  REJECTED: {
    label: "Rejected",
    icon: CalendarBlock01Icon,
    iconClass: "text-rose-600 dark:text-rose-400",
    avatarClass: "bg-rose-500/10",
  },
};

const SCHEDULE_AVATAR_VISUAL = {
  paid: STAFF_STATUS_VISUAL.APPROVED,
  pending: STAFF_STATUS_VISUAL.PENDING,
  upcoming: STAFF_STATUS_VISUAL.NOT_RECORDED,
} as const;

export type PayrollScheduleAvatarKind = keyof typeof SCHEDULE_AVATAR_VISUAL;

export function resolvePayrollPeriodAvatarKind(period: PayrollPeriodRow): PayrollScheduleAvatarKind {
  if (period.kind === "UPCOMING") return "upcoming";
  if (period.pendingCount > 0) return "pending";
  if (period.notRecordedCount > 0) return "upcoming";
  return "paid";
}

function PayrollStatusAvatar({
  icon,
  iconClass,
  avatarClass,
}: {
  icon: typeof Appointment01Icon;
  iconClass: string;
  avatarClass: string;
}) {
  return (
    <Avatar size="sm" className="size-9">
      <AvatarFallback className={`border-0 ${avatarClass}`}>
        <HugeiconsIcon icon={icon} className={iconClass} size={18} strokeWidth={2} />
      </AvatarFallback>
    </Avatar>
  );
}

export function PayrollPeriodAvatar({ period }: { period: PayrollPeriodRow }) {
  const kind = resolvePayrollPeriodAvatarKind(period);
  const visual = SCHEDULE_AVATAR_VISUAL[kind];
  return (
    <PayrollStatusAvatar
      icon={visual.icon}
      iconClass={visual.iconClass}
      avatarClass={visual.avatarClass}
    />
  );
}

export function PayrollStaffStatusAvatar({ status }: { status: StaffStatusKey }) {
  const visual = STAFF_STATUS_VISUAL[status];
  return (
    <PayrollStatusAvatar
      icon={visual.icon}
      iconClass={visual.iconClass}
      avatarClass={visual.avatarClass}
    />
  );
}

function OutlineStatusBadge({
  label,
  icon,
  iconClass,
}: {
  label: string;
  icon: typeof Appointment01Icon;
  iconClass: string;
}) {
  return (
    <Badge variant="outline" className="gap-1.5 font-normal">
      <HugeiconsIcon icon={icon} className={iconClass} size={14} strokeWidth={2} />
      {label}
    </Badge>
  );
}

export function staffStatusBadge(status: StaffStatusKey) {
  const visual = STAFF_STATUS_VISUAL[status];
  return <OutlineStatusBadge label={visual.label} icon={visual.icon} iconClass={visual.iconClass} />;
}

export function periodKindBadge(kind: PayrollPeriodRow["kind"]) {
  if (kind === "UPCOMING") {
    return (
      <OutlineStatusBadge
        label="Upcoming"
        icon={CalendarBlock01Icon}
        iconClass="text-indigo-600 dark:text-indigo-400"
      />
    );
  }
  return (
    <Badge variant="outline" className="font-normal">
      Recent
    </Badge>
  );
}

export const PAYMENT_METHOD_MAP: Record<string, string> = {
  CASH: "Cash",
  POS: "POS",
  BANK_TRANSFER: "Bank Transfer",
  CHEQUE: "Cheque",
  DEPOSIT: "Deposit",
};