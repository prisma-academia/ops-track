import { platformNoticeEmail } from "@/lib/email/templates";
import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { prisma } from "@/lib/db/client";
import { applyTenantTransition } from "@/lib/tenant/lifecycle";
import { revokeAllSessionsForTenant } from "@/lib/auth/session";
import { sendEmail } from "@/lib/email/send";

/**
 * Vercel Cron: 0 6 * * *  (daily at 06:00 UTC)
 * Suspends tenants whose trial has expired and have no active subscription.
 */
export async function GET(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  // BIL-008: with self-serve billing on, /api/platform/cron/billing owns the lifecycle.
  if (selfServeBillingEnabled()) return NextResponse.json({ skipped: "self_serve_billing" });

  const now = new Date();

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

  return NextResponse.json({ suspended, checked: expired.length });
}
// Schedulers may call with POST; same handler.
export { GET as POST };
