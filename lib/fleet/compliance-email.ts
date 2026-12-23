import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { urls } from "@/lib/hosts";

/**
 * FLT-007 follow-up: the document expiry alert by e-mail. Staff (owners and
 * truck/driver managers) get the whole list with a link to the fleet
 * documents page; each transporter's portal logins (ADMIN and OPERATIONS)
 * get only the lines about their own trucks and drivers, with a link to the
 * portal's Trucks & drivers page. Best effort: the in-app notice and the
 * once-per-stage marker are already saved.
 */
export async function emailComplianceAlert(input: { tenantId: string; title: string; staff: Array<{ email: string; name: string | null }>; lines: Array<{ text: string; transporterId: string | null }> }): Promise<number> {
  let sent = 0;
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: input.tenantId } });
    if (!tenant) return 0;
    const brand = emailBrandFromTenant(tenant);
    const send = async (to: string, name: string | null, lines: string[], footer: string, action: { label: string; url: string }) => {
      try {
        await sendEmail({ to, subject: `${tenant.name}: ${input.title.toLowerCase()}`, html: notificationEmail({ name, title: input.title, body: `${lines.join("\n")}\n\n${footer}`, moduleLabel: tenant.name, brand, action }) });
        sent++;
      } catch (err) {
        logger.warn({ err, tenantId: input.tenantId }, "compliance_alert_email_failed");
      }
    };

    const all = input.lines.map((l) => l.text);
    const staffLink = { label: "Open fleet documents", url: urls.tenant(tenant.slug, "/admin/fleet/compliance") };
    await Promise.all(input.staff.map((s) => send(s.email, s.name, all, "Renew them on the truck or driver page.", staffLink)));

    const byTransporter = new Map<string, string[]>();
    for (const l of input.lines) if (l.transporterId) byTransporter.set(l.transporterId, [...(byTransporter.get(l.transporterId) ?? []), l.text]);
    if (byTransporter.size) {
      const members = await prisma.transporterMember.findMany({
        where: { tenantId: input.tenantId, transporterId: { in: [...byTransporter.keys()] }, status: "ACTIVE", role: { in: ["ADMIN", "OPERATIONS"] }, transporter: { isActive: true, status: "ACTIVE" } },
        select: { email: true, fullName: true, transporterId: true },
      });
      const portalLink = { label: "See your trucks and drivers", url: urls.tenant(tenant.slug, "/partner/fleet") };
      await Promise.all(members.map((m) => send(m.email, m.fullName, byTransporter.get(m.transporterId) ?? [], `Send the renewed documents to ${tenant.name}. An expired licence, insurance or road-worthiness certificate stops the truck or driver being given trips.`, portalLink)));
    }
  } catch (err) {
    logger.warn({ err, tenantId: input.tenantId }, "compliance_alert_emails_failed");
  }
  return sent;
}
