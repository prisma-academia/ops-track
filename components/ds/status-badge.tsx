import type { ReactNode } from "react";
import { CircleCheck, CircleDashed, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * UX-002: one status badge. State is never colour alone: every tone has its
 * own icon, and the label is always text.
 */
export type Tone = "success" | "warning" | "danger" | "info" | "neutral";

const TONE: Record<Tone, { className: string; icon: LucideIcon }> = {
  success: { className: "bg-success-soft text-success-soft-foreground border-success-border", icon: CircleCheck },
  warning: { className: "bg-warning-soft text-warning-soft-foreground border-warning-border", icon: TriangleAlert },
  danger: { className: "bg-destructive-soft text-destructive-soft-foreground border-destructive-border", icon: OctagonAlert },
  info: { className: "bg-info-soft text-info-soft-foreground border-info-border", icon: Info },
  neutral: { className: "bg-neutral-soft text-neutral-soft-foreground border-neutral-border", icon: CircleDashed },
};

/** The usual tone for a workflow status, so screens agree on what green means. */
const STATUS_TONE: Record<string, Tone> = {
  APPROVED: "success", ACTIVE: "success", PAID: "success", CLEARED: "success", COMPLETED: "success", DISPENSED: "success", DELIVERED: "success", LOCKED: "success", POSTED: "success", RESOLVED: "success", CONFIRMED: "success",
  PENDING: "warning", PENDING_APPROVAL: "warning", SUBMITTED: "warning", UNDER_REVIEW: "warning", PART_PAID: "warning", IN_TRANSIT: "warning", APPLIED: "warning", RETURNED: "warning", OVERDUE: "danger", REOPENED: "warning", DISPUTED: "warning", COMPUTED: "info",
  REJECTED: "danger", DECLINED: "danger", FAILED: "danger", CANCELLED: "neutral", VOIDED: "neutral", LOSS: "danger", SUSPENDED: "danger", EXPIRED: "neutral",
  DRAFT: "neutral", OPEN: "info", ISSUED: "info", NEW: "info", CLOSED: "neutral", ARCHIVED: "neutral",
};

export function toneFor(status: string | null | undefined): Tone {
  return STATUS_TONE[(status ?? "").toUpperCase()] ?? "neutral";
}

/** "PENDING_APPROVAL" → "Pending approval". */
export function statusLabel(status: string): string {
  const s = status.replace(/_/g, " ").toLowerCase();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

export function StatusBadge({ tone, status, children, className }: { tone?: Tone; status?: string | null; children?: ReactNode; className?: string }) {
  const t = TONE[tone ?? toneFor(status)];
  const Icon = t.icon;
  return (
    <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap", t.className, className)}>
      <Icon aria-hidden="true" className="size-3.5 shrink-0" />
      {children ?? (status ? statusLabel(status) : null)}
    </span>
  );
}
