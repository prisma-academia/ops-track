import Link from "next/link";
import { Gauge, OctagonAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { planLimitPrompt, type CountedLimit } from "@/lib/billing/limit-prompt";
import { selfServeBillingEnabled } from "@/lib/billing/access";

/**
 * SS-005: the in-page plan limit prompt on the screens that add stations,
 * trucks, users or clients. Near the limit it is a quiet note; at the limit
 * it says so before the form is filled, with **Upgrade** for the owner (or
 * "ask your workspace owner" for everyone else). Server component; renders
 * nothing when plan rules don't apply or there is room.
 */
export async function PlanLimitNotice({
  tenantId,
  limit,
  isOwner,
  className,
}: {
  tenantId: string;
  limit: CountedLimit;
  isOwner: boolean;
  className?: string;
}) {
  const prompt = await planLimitPrompt(tenantId, limit);
  if (!prompt) return null;
  const at = prompt.state === "at";
  const canUpgrade = isOwner && selfServeBillingEnabled();
  const Icon = at ? OctagonAlert : Gauge;
  return (
    <div
      role={at ? "alert" : "status"}
      className={cn(
        "flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:items-center sm:justify-between",
        at ? "border-warning-border bg-warning-soft text-warning-soft-foreground" : "border-info-border bg-info-soft text-info-soft-foreground",
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <Icon className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="text-sm font-semibold">{prompt.title}</p>
          <p className="text-sm">
            {prompt.body}
            {canUpgrade ? null : at ? " Ask your workspace owner to upgrade the plan." : null}
          </p>
        </div>
      </div>
      {canUpgrade ? (
        <Button asChild size="sm" variant={at ? "default" : "outline"} className="shrink-0">
          <Link href={`/admin/workspace/billing?upsell=${prompt.key}`}>{at ? "Upgrade plan" : "See plans"}</Link>
        </Button>
      ) : null}
    </div>
  );
}
