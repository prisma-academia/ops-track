import { prisma } from "@/lib/db/client";
import type { SessionUserType } from "@/lib/generated/prisma/enums";
import { revokeAllSessionsForUser } from "@/lib/auth/session";

/**
 * ID-006 (US-2.7): everything that lets a person back in after they are
 * suspended or offboarded: live sessions, outstanding password-reset links
 * and unused sign-up hand-off codes. Authored records are kept. Callers set
 * the user's status and write the audit entry.
 */
export async function cutAccess(userType: SessionUserType, userId: string) {
  await revokeAllSessionsForUser(userType, userId);
  const resetLinks = (await prisma.passwordResetToken.deleteMany({ where: { userType, userId } })).count;
  const handoffCodes = (await prisma.handoffCode.deleteMany({ where: { userType, userId, usedAt: null } })).count;
  return { resetLinks, handoffCodes };
}
