import { z } from "zod";
import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { updateKioskDevice } from "@/lib/auth/kiosk";

/**
 * ID-004: the kiosk app reports its push token and version (key in `x-kiosk-key`, no cookies).
 * The token follows whoever is signed in on the kiosk; `pushToken: null` drops it.
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  csrf: false,
  idempotent: false,
  rateLimit: RATE_PRESETS.KIOSK_PIN,
  body: z.object({
    pushToken: z.string().trim().min(1).max(400).nullable().optional(),
    appVersion: z.string().trim().max(40).optional(),
    platform: z.enum(["IOS", "ANDROID", "WEB", "OTHER"]).optional(),
  }),
  handler: async ({ request, body }) => updateKioskDevice(request.headers.get("x-kiosk-key") ?? "", body),
});
