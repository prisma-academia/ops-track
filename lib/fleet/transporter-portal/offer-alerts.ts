import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { toWhatsAppNumber, whatsappAdapter, type WhatsAppAdapter } from "@/lib/comms/whatsapp";
import { portalLink } from "@/lib/fleet/transporter-portal/members";

/**
 * FLT-012 follow-up: tell a transporter's portal logins (ADMIN and
 * OPERATIONS, the roles that answer offers) about a trip offer, by e-mail
 * and, when the login has a phone number and WhatsApp is set up, on WhatsApp
 * through the adapter (D-08). Two moments: a new offer, and an offer about
 * to expire without an answer (once per offer, `expiryReminderAt`).
 * Best effort: the offer itself is already saved.
 */

/** How long before expiry the reminder goes out. */
export const OFFER_REMINDER_LEAD_HOURS = 2;

export type OfferAlertKind = "new" | "expiring";
type Deps = { adapter?: WhatsAppAdapter | null };

const L = (n: number) => `${n.toLocaleString("en-NG")} L`;
const when = (d: Date) => d.toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" });

/** Pure: the title and text of the message. */
export function offerAlertText(kind: OfferAlertKind, input: { tenantName: string; destination: string; litres: number; ratePerLiter: number | null; expiresAt: Date | null; depot: string | null }) {
  const rate = input.ratePerLiter == null ? "" : ` at ${input.ratePerLiter.toLocaleString("en-NG")} per litre`;
  const from = input.depot ? ` from ${input.depot}` : "";
  const title = kind === "new" ? `New trip offer from ${input.tenantName}` : `Trip offer from ${input.tenantName} expires soon`;
  const lead = kind === "new" ? `${L(input.litres)}${from} to ${input.destination}${rate}.` : `You have not answered the offer of ${L(input.litres)}${from} to ${input.destination}${rate}.`;
  const until = input.expiresAt ? `Answer before ${when(input.expiresAt)}.` : "";
  const body = [lead, until, "Open the transporter portal to accept it with a truck and driver, or decline it."].filter(Boolean).join("\n");
  return { title, body };
}

export async function notifyOfferMembers(tenantId: string, offerId: string, kind: OfferAlertKind, deps: Deps = {}) {
  const result = { emails: 0, whatsapp: 0, failed: 0 };
  try {
    const offer = await prisma.transportInvitation.findFirst({
      where: { id: offerId, tenantId },
      select: { transporterId: true, destination: true, litersRequested: true, ratePerLiter: true, expiresAt: true, order: { select: { sourceDepot: true } } },
    });
    if (!offer) return result;
    const [tenant, members] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.transporterMember.findMany({ where: { tenantId, transporterId: offer.transporterId, status: "ACTIVE", role: { in: ["ADMIN", "OPERATIONS"] } }, select: { email: true, fullName: true, phone: true } }),
    ]);
    if (!tenant || !members.length) return result;
    const { title, body } = offerAlertText(kind, {
      tenantName: tenant.name,
      destination: offer.destination,
      litres: Number(offer.litersRequested),
      ratePerLiter: offer.ratePerLiter == null ? null : Number(offer.ratePerLiter),
      expiresAt: offer.expiresAt,
      depot: offer.order.sourceDepot,
    });
    const link = portalLink(tenant.slug, "/partner/offers");
    const adapter = deps.adapter === undefined ? whatsappAdapter() : deps.adapter;
    await Promise.all(
      members.map(async (m) => {
        try {
          await sendEmail({ to: m.email, subject: title, html: notificationEmail({ name: m.fullName, title, body, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant), action: { label: "See the offer", url: link } }) });
          result.emails++;
        } catch (err) {
          result.failed++;
          logger.warn({ err, tenantId, offerId }, "transporter_offer_email_failed");
        }
        const to = toWhatsAppNumber(m.phone);
        if (!to || !adapter) return;
        try {
          await adapter.sendText(to, `${title}\n${body}\n${link}`);
          result.whatsapp++;
        } catch (err) {
          result.failed++;
          logger.warn({ err, tenantId, offerId }, "transporter_offer_whatsapp_failed");
        }
      }),
    );
  } catch (err) {
    logger.warn({ err, tenantId, offerId }, "transporter_offer_notice_failed");
  }
  return result;
}

/**
 * Job: offers still pending that expire within the next
 * OFFER_REMINDER_LEAD_HOURS get one reminder. The offer is claimed
 * (`expiryReminderAt`) before sending, so overlapping runs send once.
 */
export async function runOfferExpiryReminders(now: Date = new Date()) {
  const horizon = new Date(now.getTime() + OFFER_REMINDER_LEAD_HOURS * 3_600_000);
  const due = await prisma.transportInvitation.findMany({
    where: { status: "PENDING", expiryReminderAt: null, expiresAt: { gt: now, lte: horizon } },
    select: { id: true, tenantId: true },
    take: 500,
  });
  let reminded = 0;
  for (const o of due) {
    const claimed = await prisma.transportInvitation.updateMany({ where: { id: o.id, tenantId: o.tenantId, status: "PENDING", expiryReminderAt: null }, data: { expiryReminderAt: now } });
    if (claimed.count !== 1) continue;
    await runWithContext({ mode: "tenant-admin", tenantId: o.tenantId }, () => notifyOfferMembers(o.tenantId, o.id, "expiring"));
    reminded++;
  }
  return { due: due.length, reminded };
}
