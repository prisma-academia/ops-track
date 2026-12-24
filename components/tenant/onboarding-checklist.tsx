import Link from "next/link";
import { CheckCircle2, Circle } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { onboardingSteps } from "@/lib/tenant/onboarding";
import { ChecklistHide } from "./onboarding-checklist-hide";

/** SS-004: go-live checklist on the dashboard for owners, until everything is done. */
export async function OnboardingChecklist({ tenantId, module, isOwner }: { tenantId: string; module: "STATION" | "FLEET"; isOwner: boolean }) {
  if (!isOwner) return null;
  const steps = await onboardingSteps(tenantId, module);
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const next = steps.find((s) => !s.done);
  return (
    <ChecklistHide storageKey={`opstrack:onboarding-hidden:${tenantId}:${module}`}>
      <Card>
        <CardHeader>
          <CardTitle>Get set up</CardTitle>
          <CardDescription>
            {done} of {steps.length} done. Each step ticks itself once it&apos;s in place.{" "}
            <Link href="/admin/workspace/setup" className="font-medium text-foreground underline underline-offset-4">
              Import from a spreadsheet
            </Link>
            .
          </CardDescription>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-muted" role="progressbar" aria-label="Setup progress" aria-valuemin={0} aria-valuemax={steps.length} aria-valuenow={done}>
            <div className="h-full rounded-full bg-primary" style={{ width: `${(done / steps.length) * 100}%` }} />
          </div>
        </CardHeader>
        <CardContent>
          <ol className="grid gap-2 sm:grid-cols-2">
            {steps.map((s) => (
              <li key={s.key}>
                <Link
                  href={s.href}
                  className={`flex items-start gap-3 rounded-md border p-3 text-sm hover:bg-muted ${s === next ? "border-primary" : "border-border"}`}
                >
                  {s.done ? (
                    <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
                  ) : (
                    <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                  )}
                  <span>
                    <span className={s.done ? "text-muted-foreground line-through decoration-1" : "font-medium"}>{s.title}</span>
                    <span className="sr-only">{s.done ? " (done)" : " (to do)"}</span>
                    {!s.done ? <span className="block text-muted-foreground">{s.hint}</span> : null}
                  </span>
                </Link>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </ChecklistHide>
  );
}
