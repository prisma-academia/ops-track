import { defineRoute } from "@/lib/api/define-route";
import { mfaStatus } from "@/lib/auth/mfa";

/** ID-005: is two-step sign-in on for me, and how many recovery codes are left? */
export const GET = defineRoute({
  auth: { kind: "tenant" },
  handler: async ({ actor }) => {
    const s = await mfaStatus({ type: "TENANT", id: actor.userId });
    return { enabled: !!s.enabledAt, enabledAt: s.enabledAt, recoveryLeft: s.recoveryLeft };
  },
});
