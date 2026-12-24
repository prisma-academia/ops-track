import { defineRoute } from "@/lib/api/define-route";
import { startMfaSetup } from "@/lib/auth/mfa";

/** ID-005: begin authenticator enrolment for the signed-in staff member (QR code and key). */
export const POST = defineRoute({
  auth: { kind: "tenant", allowMfaEnrolment: true }, // Q5: reachable before enrolment
  idempotent: false,
  handler: async ({ actor }) => startMfaSetup({ type: "TENANT", id: actor.userId }),
});
