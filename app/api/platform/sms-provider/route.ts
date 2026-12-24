import { PERMISSIONS } from "@/lib/auth/guards";
import { defineRoute } from "@/lib/api/define-route";
import { smsProviderStatus } from "@/lib/comms/sms-provider-status";

export const dynamic = "force-dynamic";

/** NOT-004: the SMS provider (Termii) for the console: set up or not, balance, sender ids, OTP route. Never the key. */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async () => smsProviderStatus(),
});
