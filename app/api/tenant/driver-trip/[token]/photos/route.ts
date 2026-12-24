import { defineRoute } from "@/lib/api/define-route";
import { audit } from "@/lib/auth/audit";
import { DriverPhotoBody, storeDriverPhoto, withDriverLink } from "@/lib/fleet/driver-trip";

export const runtime = "nodejs";

/**
 * FLT-011 / FLT-010 follow-ups: the driver uploads a photo from the trip link
 * (loading ticket, seals, delivery note, a receipt). The phone shrinks it and
 * sends it as a data URL; the answer is the file reference to attach to the
 * check-in, proof of delivery or expense that follows.
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  body: DriverPhotoBody,
  idempotent: false,
  rateLimit: { name: "driver-trip-photo", limit: 40, windowSeconds: 15 * 60 },
  handler: async ({ body, params, meta }) =>
    withDriverLink((params as { token: string }).token, async (link) => {
      const out = await storeDriverPhoto(link, body);
      await audit({
        module: "FLEET", actorType: "SYSTEM", actorId: `driver-link:${link.linkId}`, tenantId: link.tenantId, action: "driver_photo.upload",
        targetType: "Transport", targetId: link.transportId, after: { purpose: body.purpose, key: out.key, bytes: out.bytes, contentType: out.contentType }, ip: meta.ip, userAgent: meta.userAgent,
      });
      return { url: out.url };
    }),
});
