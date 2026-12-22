import { prisma } from "@/lib/db/client";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { urls } from "@/lib/hosts";
import { BRIEF_KIND } from "./generate";
import type { BriefNarrative } from "./prompt";

/** Outbox subscriber for `brief.ready`: e-mail owners once each (per-recipient idempotent). */
export async function deliverBriefEmail(event: { id: string; tenantId: string | null; payload: unknown }): Promise<void> {
  if (!event.tenantId) return;
  const { forDate } = event.payload as { forDate: string };
  const [insight, tenant, owners] = await Promise.all([
    prisma.aiInsight.findUnique({ where: { tenantId_kind_forDate_audience: { tenantId: event.tenantId, kind: BRIEF_KIND, forDate, audience: "owner" } } }),
    prisma.tenant.findUnique({ where: { id: event.tenantId }, select: { name: true, slug: true } }),
    prisma.tenantUser.findMany({ where: { tenantId: event.tenantId, isOwner: true, status: "ACTIVE" }, select: { email: true, firstName: true } }),
  ]);
  if (!insight || !tenant) return;
  const n = insight.narrative as BriefNarrative;
  const section = (title: string, items: string[]) => (items.length ? `\n\n${title}\n${items.map((i) => `• ${i}`).join("\n")}` : "");
  const disclosure = insight.source === "ai" ? "\n\nWritten by AI from your recorded figures; every number is checked against your records before sending." : "";
  const body = `${n.headline}${section("Highlights", n.highlights)}${section("Watch out", n.watchouts)}${section("Today", n.actions)}${disclosure}\n\nOpen your dashboard: ${urls.tenant(tenant.slug, "/admin")}`;
  let failed: unknown = null;
  for (const o of owners) {
    const subscriber = `email:${o.email.toLowerCase()}`;
    if (await prisma.processedEvent.findUnique({ where: { eventId_subscriber: { eventId: event.id, subscriber } } })) continue;
    try {
      await sendEmail({
        to: o.email,
        subject: `Morning brief — ${tenant.name}, ${forDate}`,
        html: notificationEmail({ name: o.firstName, title: `Morning brief for ${forDate}`, body, moduleLabel: "Daily brief" }),
        text: body,
      });
      await prisma.processedEvent.createMany({ data: [{ eventId: event.id, subscriber }], skipDuplicates: true });
    } catch (err) {
      failed = err;
    }
  }
  if (failed) throw failed;
}
