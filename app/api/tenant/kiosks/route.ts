import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { DeviceInput } from "@/lib/auth/devices";
import { enrolKiosk } from "@/lib/auth/kiosk";

/** ID-004: the business's kiosks, with who is on each now. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_USERS_READ.key, module: "STATION" },
  handler: async ({ actor }) => {
    const kiosks = await prisma.device.findMany({
      where: { tenantId: actor.tenantId, kioskStationId: { not: null }, revokedAt: null },
      orderBy: { createdAt: "asc" },
      select: { id: true, name: true, platform: true, kioskStationId: true, currentUserId: true, lastSeenAt: true, _count: { select: { kioskPins: true } } },
    });
    return { kiosks };
  },
});

/** ID-004: enrol a shared phone as a station kiosk. The kiosk key is returned once: the app keeps it. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_USERS_WRITE.key, module: "STATION" },
  body: z.object({ stationId: z.string(), device: DeviceInput }),
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const { device, kioskKey } = await enrolKiosk({ tenantId: actor.tenantId, stationId: body.stationId, managerId: actor.userId, device: body.device, ip: meta.ip });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "kiosk.enrol", targetType: "Device", targetId: device.id, after: { stationId: body.stationId, name: device.name }, ip: meta.ip, userAgent: meta.userAgent });
    return { kioskId: device.id, kioskKey };
  },
});
