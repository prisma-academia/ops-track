import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { kioskByKey, lockKiosk } from "@/lib/auth/kiosk";

/** ID-004: lock the kiosk (the app also calls this after inactivity): whoever was on it is signed out. */
export const POST = defineRoute({
  auth: { kind: "public" },
  csrf: false,
  idempotent: false,
  rateLimit: RATE_PRESETS.KIOSK_PIN,
  handler: async ({ request }) => {
    const device = await kioskByKey(request.headers.get("x-kiosk-key") ?? "");
    await lockKiosk(device.id);
    return { locked: true };
  },
});
