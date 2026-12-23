import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { defineRoute } from "@/lib/api/define-route";
import { RATE_PRESETS } from "@/lib/auth/rate-limit";
import { insertSession } from "@/lib/auth/session";
import { issueRefreshToken, spendRefreshToken } from "@/lib/auth/devices";

/**
 * ID-003: trade a refresh token for a new session and the next refresh token.
 * Mobile only: no cookie is read or set, so there is nothing for CSRF to ride on.
 */
export const POST = defineRoute({
  auth: { kind: "public" },
  csrf: false,
  idempotent: false,
  rateLimit: RATE_PRESETS.REFRESH,
  body: z.object({ refreshToken: z.string().min(20).max(200) }),
  // ARCH-008: typed in the OpenAPI document and the generated client.
  response: z.object({
    token: z.string().describe("New session token (bearer)."),
    expiresAt: z.iso.datetime(),
    refreshToken: z.string().describe("The next refresh token; the one sent is now spent."),
    refreshExpiresAt: z.iso.datetime(),
    deviceId: z.string(),
  }),
  handler: async ({ body, meta }) => {
    const device = await spendRefreshToken(body.refreshToken);
    const mustChange =
      device.userType === "TENANT" ? (await prisma.tenantUser.findUnique({ where: { id: device.userId }, select: { mustChangePassword: true } }))?.mustChangePassword
      : device.userType === "CLIENT" ? (await prisma.client.findUnique({ where: { id: device.userId }, select: { mustChangePassword: true } }))?.mustChangePassword
      : false;
    const { token, expiresAt } = await insertSession({ userId: device.userId, userType: device.userType, tenantId: device.tenantId, scope: mustChange ? "MUST_CHANGE_PASSWORD" : "FULL", ip: meta.ip, userAgent: meta.userAgent, deviceId: device.id });
    const next = await issueRefreshToken(device.id);
    await prisma.device.update({ where: { id: device.id }, data: { lastSeenAt: new Date(), lastIp: meta.ip } });
    return { token, expiresAt, ...next, deviceId: device.id };
  },
});
