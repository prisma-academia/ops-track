import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { CheckInBody, recordCheckIn, withDriverLink } from "@/lib/fleet/driver-trip";

/**
 * FLT-011: the driver checks in (at depot, loaded, departed, arrived) with the
 * phone's location. Queued taps are resent with the same `clientRef`, which
 * records once (no Idempotency-Key needed).
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  body: CheckInBody,
  idempotent: false,
  rateLimit: { name: "driver-trip-check-in", limit: 60, windowSeconds: 15 * 60 },
  handler: async ({ body, params, meta }) =>
    withDriverLink((params as { token: string }).token, async (link) => {
      const out = await recordCheckIn(link, body);
      if (!out.replay) {
        await audit({
          module: "FLEET", actorType: "SYSTEM", actorId: `driver-link:${link.linkId}`, tenantId: link.tenantId, action: `driver_check_in.${body.stage.toLowerCase()}`,
          targetType: "Transport", targetId: link.transportId, after: { checkInId: out.checkIn.id, at: body.at, milestone: out.milestone, located: body.latitude != null }, ip: meta.ip, userAgent: meta.userAgent,
        });
      }
      return out;
    }),
});
