import { onboardingChecklist } from "@/lib/onboarding/checklist";

/**
 * SS-004 (W10): the go-live checklist on the dashboard, worked out from what
 * the workspace already has, so it ticks itself as the owner sets things up.
 *
 * PLAT-003: there is one checklist, lib/onboarding/checklist.ts (also behind
 * the Setup & imports page). This card shows its steps for one module plus
 * the shared ones; a step the owner skipped there counts as done here.
 */
export type OnboardingStep = { key: string; title: string; hint: string; href: string; done: boolean };

export async function onboardingSteps(tenantId: string, module: "STATION" | "FLEET"): Promise<OnboardingStep[]> {
  const { steps } = await onboardingChecklist(tenantId);
  return steps
    .filter((s) => s.module === null || s.module === module)
    .map((s) => ({
      key: s.key,
      title: s.title,
      hint: s.hint,
      // Staff live in the area of the dashboard the owner is looking at.
      href: s.key === "staff" ? (module === "STATION" ? "/admin/station/users" : "/admin/fleet/users") : s.href,
      done: s.status !== "todo",
    }));
}
