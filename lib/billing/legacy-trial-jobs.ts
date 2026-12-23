import { platformNoticeEmail } from "@/lib/email/templates";
import { prisma } from "@/lib/db/client";
import { applyTenantTransition } from "@/lib/tenant/lifecycle";
import { revokeAllSessionsForTenant } from "@/lib/auth/session";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";

/**
 * The trial and subscription jobs from before self-serve billing (BIL-008).
 * They run only while self-serve billing is off; the cron routes check that.
 * Moved out of the route files (ARCH-003) unchanged.
 */

/** Marks expired subscriptions and alerts the platform admin. Does NOT auto-suspend tenants. */
export async function expireSubscriptions(now = new Date()): Promise<{ expired: number }> {
  const expiredSubs = await prisma.tenantSubscription.findMany({
    where: { status: "ACTIVE", endDate: { lt: now } },
    include: { tenant: { select: { name: true } } },
  });

  for (const sub of expiredSubs) {
    await prisma.tenantSubscription.update({ where: { id: sub.id }, data: { status: "EXPIRED" } });
  }

  if (expiredSubs.length > 0) {
    const list = expiredSubs.map((s) => `${s.tenant.name} (ended ${s.endDate.toDateString()})`);
    try {
      await sendEmail({
        to: env.PLATFORM_ADMIN_EMAIL ?? "admin@opstrack.app",
        subject: `${expiredSubs.length} subscription(s) expired — action required`,
        html: platformNoticeEmail({ title: "Subscriptions expired", paragraphs: ["The following subscriptions have expired and may need renewal or suspension:"], list }),
      });
    } catch { /* ignore */ }
  }

  return { expired: expiredSubs.length };
}

/** Suspends tenants whose trial has expired and have no active subscription. */
export async function expireTrials(now = new Date()): Promise<{ suspended: number; checked: number }> {
  // Find expired-trial tenants with no active subscription
  const expired = await prisma.tenant.findMany({
    where: {
      status: "ACTIVE",
      trialEndsAt: { lt: now },
      subscriptions: { none: { status: "ACTIVE", endDate: { gt: now } } },
    },
    include: {
      users: { where: { isOwner: true }, take: 1, select: { email: true, firstName: true } },
    },
  });

  let suspended = 0;
  for (const tenant of expired) {
    // TEN-002: through the tenant machine, so the reason and suspension date are recorded.
    await applyTenantTransition({ tenantId: tenant.id, action: "suspend", reason: "Trial ended without a subscription", actorId: "cron:expire-trials", now });
    await revokeAllSessionsForTenant(tenant.id);
    await prisma.activityLog.create({
      data: {
        tenantId: tenant.id,
        actorType: "SYSTEM",
        actorId: "cron:expire-trials",
        action: "tenant.trial_expired",
        targetType: "Tenant",
        targetId: tenant.id,
        afterJson: { status: "SUSPENDED", reason: "trial_expired" },
      },
    });
    const owner = tenant.users[0];
    if (owner) {
      try {
        await sendEmail({
          to: owner.email,
          subject: "Your OpsTrack trial has ended",
          html: platformNoticeEmail({ title: "Your trial has ended", name: owner.firstName ?? null, paragraphs: [`Your OpsTrack trial for ${tenant.name} has ended. Please contact us to continue using the platform.`] }),
        });
      } catch { /* ignore email errors */ }
    }
    suspended++;
  }

  return { suspended, checked: expired.length };
}

/** Sends warning emails at 5-day and 1-day marks before trial expiry. */
export async function warnTrials(now = new Date()): Promise<{ sent5DayWarnings: number; sent1DayWarnings: number }> {
  const in5Days = new Date(now.getTime() + 5 * 24 * 60 * 60 * 1000);
  const in1Day = new Date(now.getTime() + 1 * 24 * 60 * 60 * 1000);

  function dateRange(base: Date) {
    const start = new Date(base); start.setHours(0, 0, 0, 0);
    const end = new Date(base); end.setHours(23, 59, 59, 999);
    return { gte: start, lte: end };
  }

  async function notify(windowDate: Date, label: string) {
    const tenants = await prisma.tenant.findMany({
      where: {
        status: "ACTIVE",
        trialEndsAt: dateRange(windowDate),
        subscriptions: { none: { status: "ACTIVE", endDate: { gt: now } } },
      },
      include: { users: { where: { isOwner: true }, take: 1, select: { email: true, firstName: true } } },
    });
    for (const tenant of tenants) {
      const owner = tenant.users[0];
      if (!owner) continue;
      try {
        await sendEmail({
          to: owner.email,
          subject: `Your OpsTrack trial expires ${label}`,
          html: platformNoticeEmail({ title: `Your trial expires ${label}`, name: owner.firstName ?? null, paragraphs: [`Your trial for ${tenant.name} expires ${label}. Contact us to keep access.`] }),
        });
      } catch { /* ignore */ }
    }
    return tenants.length;
  }

  const [sent5d, sent1d] = await Promise.all([notify(in5Days, "in 5 days"), notify(in1Day, "tomorrow")]);
  return { sent5DayWarnings: sent5d, sent1DayWarnings: sent1d };
}
