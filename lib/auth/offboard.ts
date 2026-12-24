import { prisma } from "@/lib/db/client";
import type { SessionUserType } from "@/lib/generated/prisma/enums";
import { revokeAllSessionsForUser } from "@/lib/auth/session";
import { revokeDevice } from "@/lib/auth/devices";
import { lockKiosk } from "@/lib/auth/kiosk";

/**
 * ID-006 (US-2.7): everything that lets a person back in after they are
 * suspended or offboarded: live sessions, their own app installs (refresh
 * tokens and push tokens die with the device), kiosk PINs, outstanding
 * password-reset links and unused sign-up hand-off codes. Authored records
 * are kept. Callers set the user's status and write the audit entry.
 *
 * Shared station kiosks are not revoked even if this person enrolled them
 * (`Device.userId` is the enrolling manager): the station keeps using them.
 * The person is signed off any kiosk they are on and loses their PINs.
 */
export async function cutAccess(userType: SessionUserType, userId: string) {
  await revokeAllSessionsForUser(userType, userId);
  const own = await prisma.device.findMany({ where: { userType, userId, revokedAt: null, kioskStationId: null }, select: { id: true } });
  for (const d of own) await revokeDevice(d.id);
  let kioskPins = 0;
  if (userType === "TENANT") {
    const onKiosk = await prisma.device.findMany({ where: { currentUserId: userId, kioskStationId: { not: null } }, select: { id: true } });
    for (const d of onKiosk) await lockKiosk(d.id);
    kioskPins = (await prisma.kioskPin.deleteMany({ where: { userId } })).count;
  }
  const resetLinks = (await prisma.passwordResetToken.deleteMany({ where: { userType, userId } })).count;
  const handoffCodes = (await prisma.handoffCode.deleteMany({ where: { userType, userId, usedAt: null } })).count;
  return { resetLinks, handoffCodes, devices: own.length, kioskPins };
}
