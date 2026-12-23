import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { switchKioskUser } from "@/lib/auth/kiosk";

/** ID-004: switch the kiosk to a staff member by PIN. Returns a short session (2 h); the previous user's ends. */
export const POST = defineRoute({
  auth: { kind: "public" },
  csrf: false,
  idempotent: false,
  rateLimit: RATE_PRESETS.KIOSK_PIN,
  body: z.object({ userId: z.string().min(1).max(100), pin: z.string().min(1).max(12) }),
  handler: async ({ request, body, meta }) => {
    const result = await switchKioskUser({ key: request.headers.get("x-kiosk-key") ?? "", userId: body.userId, pin: body.pin, ip: meta.ip, userAgent: meta.userAgent });
    await audit({ actorType: "TENANT_USER", actorId: result.userId, tenantId: result.tenantId, action: "kiosk.switch", targetType: "Station", targetId: result.stationId, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  },
});
