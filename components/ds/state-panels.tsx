import type { ReactNode } from "react";
import { Inbox, OctagonAlert, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** UX-002: what a list or page shows when there is nothing yet, and the next step. */
export function EmptyState({ title, description, action, icon: Icon = Inbox, className }: { title: string; description?: ReactNode; action?: ReactNode; icon?: LucideIcon; className?: string }) {
  return (
    <div role="status" className={cn("flex flex-col items-center gap-2 rounded-xl border border-dashed p-8 text-center", className)}>
      <Icon aria-hidden="true" className="size-8 text-muted-foreground" />
      <p className="font-medium">{title}</p>
      {description ? <p className="max-w-md text-sm text-muted-foreground">{description}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/** UX-002: something failed; say what, and how to recover. */
export function ErrorState({ title = "Something went wrong", description, action, reference, className }: { title?: string; description?: ReactNode; action?: ReactNode; reference?: string | null; className?: string }) {
  return (
    <div role="alert" className={cn("flex flex-col items-center gap-2 rounded-xl border border-destructive-border bg-destructive-soft p-8 text-center text-destructive-soft-foreground", className)}>
      <OctagonAlert aria-hidden="true" className="size-8" />
      <p className="font-medium">{title}</p>
      {description ? <p className="max-w-md text-sm">{description}</p> : null}
      {reference ? <p className="text-xs">Reference: <span className="font-mono">{reference}</span></p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}
