// Server component: a real week-on-week pill (UX-008), replacing the fixed
// "+18%" / "+10%" pills. Nothing is shown when neither week had fills.
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

import { AppIcon } from "@/components/ui/app-icon";
import type { WeekChange } from "./client-dashboard-model";

const TONES = {
  up: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
  down: "bg-rose-500/10 text-rose-600 border-rose-500/20",
  flat: "bg-muted text-muted-foreground border-border/60",
};

export function TrendPill({ change, what }: { change: WeekChange; what: string }) {
  if (change.kind === "none") return null;
  const tone = change.kind === "new" || change.pct > 0 ? "up" : change.pct < 0 ? "down" : "flat";
  const text = change.kind === "new" ? "New" : `${change.pct > 0 ? "+" : change.pct < 0 ? "−" : ""}${Math.abs(change.pct)}%`;
  const icon = tone === "up" ? ArrowUpRight : tone === "down" ? ArrowDownRight : Minus;
  const label =
    change.kind === "new"
      ? `${what}: none in the 7 days before, some in the last 7 days`
      : `${what}: ${text} in the last 7 days against the 7 days before`;
  return (
    <span
      title={label}
      aria-label={label}
      className={`flex items-center gap-1 text-xs font-mono font-medium px-2 py-0.5 rounded-full border ${TONES[tone]}`}
    >
      <span aria-hidden="true">{text}</span>
      <AppIcon icon={icon} size={11} strokeWidth={2} />
    </span>
  );
}
