import { defineRoute } from "@/lib/api/define-route";
import { PERMISSIONS } from "@/lib/auth/guards";
import { CONSOLE, getDelivery } from "@/lib/webhooks/endpoints";

/** ARCH-014: one delivery with the body that was sent and every attempt (status, time, response excerpt). */
export const GET = defineRoute({
  auth: { kind: "platform", permission: PERMISSIONS.PLATFORM_ACTIVITY_READ.key },
  handler: async ({ params }) => ({ delivery: await getDelivery(CONSOLE, params.id) }),
});
