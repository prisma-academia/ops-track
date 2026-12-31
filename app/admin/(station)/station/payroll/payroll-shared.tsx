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
/* ------------------------------------------------------------------ */
/*  Tracker-style list (shared by the periods and staff pages)         */
/* ------------------------------------------------------------------ */

const PILLS = 14;

/** Segmented pill meter; `value` is 0..1. */
export function PillMeter({ value, className }: { value: number; className?: string }) {
  const filled = Math.round(Math.max(0, Math.min(1, value)) * PILLS);
  return (
    <div
      className="flex items-center gap-1"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(value * 100)}
    >
      {Array.from({ length: PILLS }).map((_, i) => (
        <span
          key={i}
          className={`h-2 flex-1 rounded-full ${i < filled ? (className ?? "bg-primary") : "bg-muted"}`}
        />
      ))}
    </div>
  );
}

/** Outer shell: tinted header bar (title, count, filters, actions) + body. */
export function TrackerShell({
  title,
  count,
  total,
  filters,
  actions,
  children,
}: {
  title: string;
  count: number;
  total?: number;
  filters?: React.ReactNode;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-3xl border border-border/60 bg-muted/20 p-1.5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-[1.25rem] bg-muted/50 px-4 py-2.5">
        <h2 className="text-sm font-medium">
          {title}{" "}
          <span className="font-normal text-muted-foreground">
            {total !== undefined && total !== count ? `${count} of ${total} listed` : `${count} listed`}
          </span>
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          {filters}
          {actions}
        </div>
      </div>
      <div className="space-y-1.5 pt-1.5">{children}</div>
    </section>
  );
}

export function FilterPills<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; count: number }[];
}) {
  return (
    <div className="flex items-center gap-0.5 rounded-full bg-background/70 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-colors ${
            value === o.value
              ? "bg-primary text-primary-foreground"
              : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {o.label}
          <span className="tabular-nums opacity-70">{o.count}</span>
        </button>
      ))}
    </div>
  );
}

/** One card row: identity + stats on the left, a summary panel on the right. */
export function TrackerRow({
  identity,
  stats,
  panel,
}: {
  identity: React.ReactNode;
  stats?: { label: string; value: React.ReactNode }[];
  panel?: React.ReactNode;
}) {
  return (
    <article className="grid gap-3 rounded-[1.25rem] border border-border/60 bg-card p-3 md:grid-cols-[minmax(0,1fr)_17rem]">
      <div className="flex min-w-0 flex-col justify-between gap-4 p-1.5">
        <div className="min-w-0">{identity}</div>
        {stats && stats.length > 0 ? (
          <dl className="flex items-stretch gap-4 text-xs">
            {stats.map((s, i) => (
              <div key={s.label} className={`flex flex-col gap-0.5 ${i > 0 ? "border-l border-border/60 pl-4" : ""}`}>
                <dt className="text-muted-foreground">{s.label}</dt>
                <dd className="text-sm font-medium tabular-nums">{s.value}</dd>
              </div>
            ))}
          </dl>
        ) : null}
      </div>
      {panel ? <div className="flex flex-col justify-between gap-3 rounded-2xl bg-muted/40 p-3.5">{panel}</div> : null}
    </article>
  );
}

/** Bordered square avatar (matches the Orders / Transports avatars). */
export function BoxIcon({
  icon,
  iconClass,
}: {
  icon: typeof Appointment01Icon;
  iconClass?: string;
}) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-md border bg-background">
      <HugeiconsIcon icon={icon} className={iconClass} size={18} strokeWidth={2} />
    </span>
  );
}

export function periodVisual(period: PayrollPeriodRow) {
  return SCHEDULE_AVATAR_VISUAL[resolvePayrollPeriodAvatarKind(period)];
}

export function staffVisual(status: StaffStatusKey) {
  return STAFF_STATUS_VISUAL[status];
}

/** Calendar-leaf avatar: month band on top, day number below. */
export function CalendarAvatar({ date, tone }: { date: string | Date; tone?: string }) {
  const d = new Date(date);
  const month = d.toLocaleDateString("en-GB", { month: "short" }).toUpperCase();
  return (
    <span className="flex size-11 shrink-0 flex-col overflow-hidden rounded-md border bg-background text-center">
      <span className={`py-px text-[9px] font-bold leading-3 tracking-wide text-white ${tone ?? "bg-primary"}`}>
        {month}
      </span>
      <span className="flex flex-1 items-center justify-center text-base font-semibold tabular-nums leading-none">
        {d.getDate()}
      </span>
    </span>
  );
}

export function MetaLine({
  icon,
  children,
  className,
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
  className?: string;
}) {
  const Icon = icon;
  return (
    <div className={`flex items-center gap-2 text-sm ${className ?? ""}`}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{children}</span>
    </div>
  );
}
