import { platformNoticeEmail } from "@/lib/email/templates";
import { NextResponse } from "next/server";
import { requireCron } from "@/lib/api/cron-auth";
import { selfServeBillingEnabled } from "@/lib/billing/access";
import { prisma } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";

/**
 * Vercel Cron: 0 7 * * *  (daily at 07:00 UTC)
 * Marks expired subscriptions and alerts platform admin. Does NOT auto-suspend tenants.
 */
export async function GET(request: Request) {
  const denied = requireCron(request);
  if (denied) return denied;
  // BIL-008: with self-serve billing on, /api/platform/cron/billing owns the lifecycle.
  if (selfServeBillingEnabled()) return NextResponse.json({ skipped: "self_serve_billing" });

  const now = new Date();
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

  return NextResponse.json({ expired: expiredSubs.length });
}
// Schedulers may call with POST; same handler.
export { GET as POST };
