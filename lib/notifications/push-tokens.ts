import { prisma } from "@/lib/db/client";

/**
 * NOT-002: Expo push-token lifecycle for tenant users (runs inside the
 * request's tenant context, so every query is tenant-scoped).
 * - a device token belongs to one user at a time (last login wins)
 * - at most MAX_TOKENS devices per user
 * - removed on logout, on suspension/ban, and when Expo reports
 *   DeviceNotRegistered
 */
export const MAX_TOKENS = 10;

export function withToken(tokens: string[], token: string): string[] {
  return [...tokens.filter((t) => t !== token), token].slice(-MAX_TOKENS);
}

export async function registerPushToken(userId: string, token: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const others = await tx.tenantUser.findMany({
      where: { id: { not: userId }, expoPushTokens: { has: token } },
      select: { id: true, expoPushTokens: true },
    });
    for (const o of others) {
      await tx.tenantUser.update({
        where: { id: o.id },
        data: { expoPushTokens: o.expoPushTokens.filter((t) => t !== token) },
      });
    }
    const user = await tx.tenantUser.findUnique({ where: { id: userId }, select: { expoPushTokens: true } });
    if (!user) return false;
    const next = withToken(user.expoPushTokens, token);
    const changed = next.join("|") !== user.expoPushTokens.join("|");
    if (changed) await tx.tenantUser.update({ where: { id: userId }, data: { expoPushTokens: next } });
    return changed;
  });
}

export async function unregisterPushToken(userId: string, token: string): Promise<void> {
  const user = await prisma.tenantUser.findUnique({ where: { id: userId }, select: { expoPushTokens: true } });
  if (!user || !user.expoPushTokens.includes(token)) return;
  await prisma.tenantUser.update({
    where: { id: userId },
    data: { expoPushTokens: user.expoPushTokens.filter((t) => t !== token) },
  });
}

/** Remove tokens Expo says are dead. Best effort; never throws. */
export async function pruneDeadPushTokens(tokens: string[]): Promise<void> {
  if (tokens.length === 0) return;
  try {
    const dead = new Set(tokens);
    const users = await prisma.tenantUser.findMany({
      where: { expoPushTokens: { hasSome: tokens } },
      select: { id: true, expoPushTokens: true },
    });
    for (const u of users) {
      await prisma.tenantUser.update({
        where: { id: u.id },
        data: { expoPushTokens: u.expoPushTokens.filter((t) => !dead.has(t)) },
      });
    }
  } catch {
    // No tenant context (e.g. a background job) or DB error: skip pruning.
  }
}
