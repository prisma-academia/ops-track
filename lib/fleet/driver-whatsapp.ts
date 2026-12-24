import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { audit } from "@/lib/auth/audit";
import { toWhatsAppNumber, whatsappAdapter, type WhatsAppAdapter, type WhatsAppInbound } from "@/lib/comms/whatsapp";
import { CHECK_IN_STAGES, driverToken, recordCheckIn, withDriverLink, type CheckInStage } from "@/lib/fleet/driver-trip";

/**
 * FLT-011 follow-up: check-ins by WhatsApp reply, for drivers whose phone has
 * no data for the trip page. The trip-link message ends with "Reply AT DEPOT,
 * LOADED, DEPARTED or ARRIVED"; the reply arrives on the Evolution webhook
 * (D-08) and is recorded as a check-in (source WHATSAPP, no location) on the
 * driver's trip, with the same gates and milestone rules as a tap on the page.
 *
 * Only a message that starts with a check-in word, from the phone of a driver
 * whose trip has a live trip link, is taken. Anything else, or a phone with
 * live links in more than one workspace, falls through to the support desk.
 * The message id is the check-in's reference, so a webhook retry records once.
 * English, Pidgin and Hausa words are understood.
 */

const WORDS: [CheckInStage, RegExp][] = [
  ["AT_DEPOT", /^(at\s+(the\s+)?depot|depot|i\s+(don\s+)?reach\s+(the\s+)?depot|na\s+isa\s+depo|a\s+depo|depo)\b/],
  ["LOADED", /^(loaded|load(ed)?\s+done|i\s+don\s+load|don\s+load|an\s+loda|na\s+loda|loda)\b/],
  ["DEPARTED", /^(departed|depart|left|leaving|moving|i\s+don\s+comot|don\s+comot|comot|na\s+tashi|an\s+tashi|tashi)\b/],
  ["ARRIVED", /^(arrived|arrive|reached|i\s+don\s+reach|don\s+reach|na\s+iso|an\s+iso|iso|na\s+isa)\b/],
];

/** Pure: the check-in a WhatsApp text asks for, and whatever follows the word as a note. */
export function parseCheckInText(text: string): { stage: CheckInStage; note: string | null } | null {
  const clean = text.trim().toLowerCase().replace(/[*_~`]/g, "").replace(/\s+/g, " ");
  for (const [stage, re] of WORDS) {
    const m = clean.match(re);
    if (m) {
      const rest = text.trim().slice(m[0].length).replace(/^[\s,.:;-]+/, "").trim();
      return { stage, note: rest ? rest.slice(0, 500) : null };
    }
  }
  return null;
}

const DONE: Record<CheckInStage, string> = { AT_DEPOT: "At the depot", LOADED: "Loaded", DEPARTED: "Departed", ARRIVED: "Arrived" };

export type WhatsAppCheckInOutcome = "checked_in" | "replayed" | "refused" | null;

/**
 * Take an inbound WhatsApp message as a driver check-in if it is one. Returns
 * null when it is not (the caller sends it on to the support desk). Runs in
 * the platform context (the webhook), and binds the trip's workspace itself.
 */
export async function tryDriverWhatsAppCheckIn(m: WhatsAppInbound, deps: { adapter?: WhatsAppAdapter | null; now?: Date } = {}): Promise<WhatsAppCheckInOutcome> {
  const parsed = parseCheckInText(m.text);
  if (!parsed || !CHECK_IN_STAGES.includes(parsed.stage)) return null;
  const now = deps.now ?? new Date();

  // Live links on trips on the road whose driver has a phone; few at any time, so the numbers are matched here.
  const links = await prisma.driverTripLink.findMany({
    where: { revokedAt: null, expiresAt: { gt: now }, transport: { status: "IN_TRANSIT", driver: { phone: { not: null } } } },
    select: { id: true, tenantId: true, transportId: true, expiresAt: true, transport: { select: { driver: { select: { phone: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 2000,
  });
  const mine = links.filter((l) => toWhatsAppNumber(l.transport.driver?.phone) === m.from);
  if (!mine.length) return null;
  // One live link per trip; a driver on two trips at once in one workspace uses the newest; two workspaces is ambiguous.
  if (new Set(mine.map((l) => l.tenantId)).size > 1) return null;
  const link = mine[0];

  const adapter = deps.adapter === undefined ? whatsappAdapter() : deps.adapter;
  const reply = async (text: string) => {
    if (!adapter) return;
    try {
      await adapter.sendText(m.from, text);
    } catch (err) {
      logger.warn({ err }, "driver_whatsapp_reply_failed");
    }
  };

  try {
    const token = driverToken(link.tenantId, link.id, link.expiresAt.getTime());
    const out = await withDriverLink(token, (l) =>
      recordCheckIn(l, { stage: parsed.stage, at: now.toISOString(), clientRef: `wa-${m.providerMessageId}`.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 64), note: parsed.note }, now, "WHATSAPP"),
    );
    if (out.replay) return "replayed";
    await audit({
      module: "FLEET", actorType: "SYSTEM", actorId: `driver-link:${link.id}`, tenantId: link.tenantId, action: "driver_checkin.create",
      targetType: "DriverCheckIn", targetId: out.checkIn.id, after: { transportId: link.transportId, stage: parsed.stage, source: "WHATSAPP", milestone: out.milestone },
    });
    await reply(`${DONE[parsed.stage]}: recorded. Thank you.${parsed.stage === "ARRIVED" ? " Use your trip link for the proof of delivery." : ""}`);
    return "checked_in";
  } catch (e) {
    if (e instanceof DomainError) {
      await reply(`Not recorded: ${e.message}`);
      return "refused";
    }
    // Never lose the message over a fault here: it goes on to the support desk.
    logger.error({ err: e, transportId: link.transportId }, "driver_whatsapp_checkin_failed");
    return null;
  }
}
