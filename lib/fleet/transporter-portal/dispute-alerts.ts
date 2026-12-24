import { prisma } from "@/lib/db/client";
import { logger } from "@/lib/logger";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { toWhatsAppNumber, whatsappAdapter, type WhatsAppAdapter } from "@/lib/comms/whatsapp";
import { portalLink } from "@/lib/fleet/transporter-portal/members";
import { tenantScope } from "@/lib/db/repositories/scope";
import { settlementDisputesRepo } from "@/lib/db/repositories/settlement-disputes";

/**
 * Q20 follow-up (FLT-012): when staff decide a dispute on an approved
 * settlement, tell the transporter. The portal login that raised it, plus the
 * transporter's ADMIN and FINANCE logins, get an e-mail (notificationEmail,
 * built with the SEC-017 `html` helpers so the note can't add markup) and,
 * when the login has a phone and WhatsApp is set up, a WhatsApp message.
 * Best effort: the decision is already saved and audited.
 */

type Deps = { adapter?: WhatsAppAdapter | null };

const naira = (n: number) => `₦${Math.abs(n).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Pure: the title and text of the message. */
export function disputeDecidedText(input: {
  tenantName: string;
  decision: "ACCEPTED" | "REJECTED";
  adjustment: number | null;
  note: string | null;
  destination: string | null;
  reason: string;
}) {
  const trip = input.destination ? ` for the trip to ${input.destination}` : "";
  const accepted = input.decision === "ACCEPTED";
  const title = accepted ? `${input.tenantName} accepted your settlement dispute` : `${input.tenantName} rejected your settlement dispute`;
  const adj = input.adjustment ?? 0;
  const money = !accepted
    ? "Nothing changes on your statement."
    : adj > 0
      ? `${naira(adj)} more is owed to you. It shows as an adjustment line on this month's statement.`
      : `${naira(adj)} is taken off what is owed to you. It shows as an adjustment line on this month's statement.`;
  const lines = [
    `Your dispute${trip} has been decided.`,
    `You wrote: ${input.reason.slice(0, 300)}`,
    money,
    input.note ? `Their note: ${input.note}` : "",
  ].filter(Boolean);
  return { title, body: lines.join("\n") };
}

export async function notifyDisputeDecided(tenantId: string, disputeId: string, deps: Deps = {}) {
  const result = { emails: 0, whatsapp: 0, failed: 0 };
  try {
    const d = await settlementDisputesRepo(tenantScope()).findById(disputeId);
    if (!d || d.status === "OPEN" || !d.transporterId) return result;
    const [tenant, trip, members] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: tenantId } }),
      prisma.transport.findFirst({ where: { id: d.transportId, tenantId }, select: { destination: true } }),
      prisma.transporterMember.findMany({
        where: {
          tenantId,
          transporterId: d.transporterId,
          status: "ACTIVE",
          OR: [{ role: { in: ["ADMIN", "FINANCE"] } }, ...(d.raisedByMemberId ? [{ id: d.raisedByMemberId }] : [])],
        },
        select: { email: true, fullName: true, phone: true },
      }),
    ]);
    if (!tenant || !members.length) return result;
    const { title, body } = disputeDecidedText({
      tenantName: tenant.name,
      decision: d.status,
      adjustment: d.adjustmentAmount == null ? null : Number(d.adjustmentAmount),
      note: d.decisionNote,
      destination: trip?.destination ?? null,
      reason: d.reason,
    });
    const link = portalLink(tenant.slug, "/partner/settlements");
    const adapter = deps.adapter === undefined ? whatsappAdapter() : deps.adapter;
    await Promise.all(
      members.map(async (m) => {
        try {
          await sendEmail({ to: m.email, subject: title, html: notificationEmail({ name: m.fullName, title, body, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant), action: { label: "See your settlements", url: link } }) });
          result.emails++;
        } catch (err) {
          result.failed++;
          logger.warn({ err, tenantId, disputeId }, "settlement_dispute_email_failed");
        }
        const to = toWhatsAppNumber(m.phone);
        if (!to || !adapter) return;
        try {
          await adapter.sendText(to, `${title}\n${body}\n${link}`);
          result.whatsapp++;
        } catch (err) {
          result.failed++;
          logger.warn({ err, tenantId, disputeId }, "settlement_dispute_whatsapp_failed");
        }
      }),
    );
  } catch (err) {
    logger.warn({ err, tenantId, disputeId }, "settlement_dispute_decided_notice_failed");
  }
  return result;
}
