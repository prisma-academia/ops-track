import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { PodBody, recordProofOfDelivery, withDriverLink } from "@/lib/fleet/driver-trip";

/** FLT-011: the driver records a proof of delivery (receiver, litres, signature); the receiver gets a WhatsApp copy. */
export const POST = defineRoute({
  auth: { kind: "public" },
  body: PodBody,
  idempotent: false,
  rateLimit: { name: "driver-trip-pod", limit: 30, windowSeconds: 15 * 60 },
  handler: async ({ body, params, meta }) =>
    withDriverLink((params as { token: string }).token, async (link) => {
      const out = await recordProofOfDelivery(link, body);
      if (!out.replay) {
        await audit({
          module: "FLEET", actorType: "SYSTEM", actorId: `driver-link:${link.linkId}`, tenantId: link.tenantId, action: "driver_pod.create",
          targetType: "TripProofOfDelivery", targetId: out.pod.id, after: { transportId: link.transportId, deliveryId: body.deliveryId ?? null, litresReceived: body.litresReceived ?? null, signed: !!body.signature, receiverCopy: out.pod.receiverCopy }, ip: meta.ip, userAgent: meta.userAgent,
        });
      }
      return { pod: { id: out.pod.id, receiverCopy: out.pod.receiverCopy }, replay: out.replay };
    }),
});
