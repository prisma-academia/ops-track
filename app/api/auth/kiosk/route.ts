import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { kioskRoster } from "@/lib/auth/kiosk";

/** ID-004: the kiosk's "who are you?" list (names only). The kiosk sends its key in `x-kiosk-key`. */
export const GET = defineRoute({
  auth: { kind: "public" },
  rateLimit: RATE_PRESETS.KIOSK_PIN,
  handler: async ({ request }) => kioskRoster(request.headers.get("x-kiosk-key") ?? ""),
});
