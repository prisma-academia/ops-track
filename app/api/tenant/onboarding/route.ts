import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { onboardingChecklist, setStepSkipped, STEPS } from "@/lib/onboarding/checklist";

/** PLAT-003: the go-live checklist and what to do next. */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => onboardingChecklist(actor.tenantId),
});

/** PLAT-003: skip a step for now, or resume it (owner). */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change the setup checklist." },
  body: z.object({ step: z.enum(STEPS.map((s) => s.key) as [string, ...string[]]), skipped: z.boolean() }),
  handler: async ({ actor, body }) => {
    await setStepSkipped(actor.tenantId, body.step as (typeof STEPS)[number]["key"], body.skipped);
    return onboardingChecklist(actor.tenantId);
  },
});
