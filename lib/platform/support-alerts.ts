import { prisma } from "@/lib/db/client";
import { env } from "@/lib/env";
import { urls } from "@/lib/hosts";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { platformNoticeEmail } from "@/lib/email/templates";

/**
 * CON-009: staff alerts for the support desk. Every run (job
 * `support-alerts`, every 10 minutes) e-mails:
 *   - new tickets opened by a workspace or by e-mail/WhatsApp in the last day
 *     that nobody has been alerted about yet,
 *   - open tickets that have just breached their first-response or
 *     resolution target.
 * One digest per recipient: the assigned staff member when there is one,
 * otherwise the platform inbox (PLATFORM_ADMIN_EMAIL). Each ticket is alerted
 * once per kind (ProcessedEvent, subscriber "support_alert"), so a retry or a
 * second worker never sends the same alert twice. A failed send is retried on
 * the next run (the mark is only written after the e-mail went out).
 * Platform context; worker-safe (no next/* imports).
 */
const SUBSCRIBER = "support_alert";
const LOOKBACK_MS = 24 * 3_600_000;
const BATCH = 100;
const OPEN = ["OPEN", "PENDING", "ON_HOLD"] as const;

type Alert = { key: string; ticketId: string; number: number; subject: string; priority: string; kind: "new" | "first_response" | "resolution"; assignedToId: string | null };

export const alertKey = (kind: Alert["kind"], ticketId: string) => `support:${kind}:${ticketId}`;

/** One line of the digest (pure). */
export function alertLine(a: Pick<Alert, "number" | "subject" | "priority" | "kind">): string {
  const what = a.kind === "new" ? "New" : a.kind === "first_response" ? "First reply overdue" : "Resolution overdue";
  return `${what}: #${a.number} ${a.subject} (${a.priority.toLowerCase()})`;
}

export async function runSupportAlerts(now = new Date()) {
  const since = new Date(now.getTime() - LOOKBACK_MS);
  const [fresh, late] = await Promise.all([
    prisma.supportTicket.findMany({
      where: { createdAt: { gte: since }, status: { in: [...OPEN] }, channel: { not: "CONSOLE" } },
      select: { id: true, number: true, subject: true, priority: true, assignedToId: true },
      orderBy: { createdAt: "asc" },
      take: BATCH,
    }),
    prisma.supportTicket.findMany({
      where: { status: { in: [...OPEN] }, OR: [{ firstRespondedAt: null, firstResponseDueAt: { lt: now } }, { resolutionDueAt: { lt: now }, slaPausedAt: null }] },
      select: { id: true, number: true, subject: true, priority: true, assignedToId: true, firstRespondedAt: true, firstResponseDueAt: true, resolutionDueAt: true, slaPausedAt: true },
      orderBy: { resolutionDueAt: "asc" },
      take: BATCH,
    }),
  ]);
  const candidates: Alert[] = [
    ...fresh.map((t) => ({ key: alertKey("new", t.id), ticketId: t.id, number: t.number, subject: t.subject, priority: t.priority, kind: "new" as const, assignedToId: t.assignedToId })),
    ...late.flatMap((t) => {
      const out: Alert[] = [];
      if (!t.firstRespondedAt && t.firstResponseDueAt < now) out.push({ key: alertKey("first_response", t.id), ticketId: t.id, number: t.number, subject: t.subject, priority: t.priority, kind: "first_response", assignedToId: t.assignedToId });
      // CON-009: no resolution alert while the clock is paused (waiting on the requester).
      if (t.resolutionDueAt < now && !t.slaPausedAt) out.push({ key: alertKey("resolution", t.id), ticketId: t.id, number: t.number, subject: t.subject, priority: t.priority, kind: "resolution", assignedToId: t.assignedToId });
      return out;
    }),
  ];
  const report = { candidates: candidates.length, alerted: 0, emails: 0, failed: 0 };
  if (!candidates.length) return report;

  const done = new Set(
    (await prisma.processedEvent.findMany({ where: { subscriber: SUBSCRIBER, eventId: { in: candidates.map((c) => c.key) } }, select: { eventId: true } })).map((r) => r.eventId),
  );
  const pending = candidates.filter((c) => !done.has(c.key));
  if (!pending.length) return report;

  const staffIds = [...new Set(pending.map((p) => p.assignedToId).filter((x): x is string => !!x))];
  const staff = new Map(
    (staffIds.length ? await prisma.platformUser.findMany({ where: { id: { in: staffIds }, status: "ACTIVE" }, select: { id: true, email: true } }) : []).map((s) => [s.id, s.email]),
  );
  const byRecipient = new Map<string, Alert[]>();
  for (const a of pending) {
    const to = (a.assignedToId && staff.get(a.assignedToId)) || env.PLATFORM_ADMIN_EMAIL;
    byRecipient.set(to, [...(byRecipient.get(to) ?? []), a]);
  }

  for (const [to, alerts] of byRecipient) {
    const breached = alerts.filter((a) => a.kind !== "new").length;
    const subject = breached ? `Support: ${breached} ticket${breached === 1 ? "" : "s"} past target` : `Support: ${alerts.length} new ticket${alerts.length === 1 ? "" : "s"}`;
    try {
      await sendEmail({
        to,
        subject,
        html: platformNoticeEmail({
          title: subject,
          paragraphs: [`Open the support desk to reply: ${urls.platform("/support")}`],
          list: alerts.map(alertLine),
        }),
      });
      await prisma.processedEvent.createMany({ data: alerts.map((a) => ({ eventId: a.key, subscriber: SUBSCRIBER })), skipDuplicates: true });
      report.emails++;
      report.alerted += alerts.length;
    } catch (err) {
      report.failed += alerts.length;
      logger.warn({ err }, "support_alert_failed");
    }
  }
  return report;
}
