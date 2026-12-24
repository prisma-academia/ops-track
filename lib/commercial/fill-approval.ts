import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { defineMachine, recordTransition } from "@/lib/state/machine";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { formatMoney } from "@/lib/format";
import { logger } from "@/lib/logger";
import { APPROVAL_TTL_MINUTES, settleFill } from "./fuel-authorisation";
import { enqueue } from "@/lib/outbox";
import { FILL_DISPENSED_EVENT } from "./fill-receipt";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { isFeatureEnabled } from "@/lib/ops/flags";
import { toWhatsAppNumber, whatsappAdapter } from "@/lib/comms/whatsapp";
import { whatsappText } from "@/lib/notifications/phone-channels";
import { closeFillApproveLinks, fillApproveLinkUrl, fillApprovers, issueFillApproveLink } from "./fill-approve-link";

/**
 * COM-002 (L14 FuelAuthorisation): a fill that needs the client admin's OK.
 * Requested → approved by the client → dispensed by the station; either side
 * can stop it before fuel flows. Money moves only when it is dispensed.
 */
type FillStatus = "PENDING_APPROVAL" | "APPROVED" | "DISPENSED" | "CANCELLED";
type FillAction = "approve" | "decline" | "dispense" | "cancel";
export const fillMachine = defineMachine<FillStatus, FillAction>("client-fill", {
  approve: { from: ["PENDING_APPROVAL"], to: "APPROVED", label: "Approve the fill" },
  decline: { from: ["PENDING_APPROVAL"], to: "CANCELLED", label: "Decline the fill" },
  dispense: { from: ["APPROVED"], to: "DISPENSED", label: "Pump the approved fill" },
  cancel: { from: ["PENDING_APPROVAL", "APPROVED"], to: "CANCELLED", label: "Cancel the fill" },
});
/** An approval older than this has to be asked for again (shared with the limit count). */
export { APPROVAL_TTL_MINUTES };

const orderSelect = {
  id: true, tenantId: true, clientId: true, status: true, liters: true, productType: true, totalAmount: true, pricePerLiter: true, createdAt: true, decidedAt: true,
  vehicle: { select: { plateNumber: true } },
  driver: { select: { fullName: true } },
  station: { select: { name: true } },
  client: { select: { email: true, companyName: true, firstName: true, billingModel: true } },
  tenant: { select: { name: true } },
} as const;

/**
 * Tell the account a fill is waiting. COM-002: the message carries a one-time
 * approve link (no sign-in, dead when the request expires), by e-mail and,
 * when the adapter is set up and the flag is on, WhatsApp (D-08). Best
 * effort: the fill is already recorded and also shows in the portal.
 */
export async function askClientToApprove(orderId: string) {
  const o = await prisma.clientFuelOrder.findFirst({ where: { id: orderId }, select: { ...orderSelect, client: { select: { email: true, phone: true, companyName: true, firstName: true, billingModel: true } }, tenant: { select: { name: true, slug: true, settingsJson: true } } } });
  if (!o || o.status !== "PENDING_APPROVAL") return;
  // R2-3: one link each for the account login and every active member who may approve.
  let approvers = await fillApprovers(o.tenantId, o.clientId).catch((err) => {
    logger.warn({ err, orderId }, "fill_approvers_failed");
    return [];
  });
  if (!approvers.length) approvers = [{ loginId: o.clientId, memberId: null, role: "OWNER", email: o.client.email, name: o.client.companyName || o.client.firstName || "there", phone: o.client.phone ?? null }];
  const title = `${o.driver.fullName} is waiting at ${o.station.name}`;
  const subject = `Approve a fill: ${o.vehicle.plateNumber}, ${Number(o.liters)} L ${o.productType}`;
  const others = approvers.length > 1 ? " Others on your account got the same request; the first answer counts." : "";
  const bodyFor = (url: string | null) =>
    `${Number(o.liters)} L of ${o.productType} for ${o.vehicle.plateNumber}, ${formatMoney(Number(o.totalAmount))} at ₦${Number(o.pricePerLiter)}/L.\n${url ? "Approve or decline it from the link (it works once)" : "Approve or decline it in your client portal under Fuel orders"}. It expires after ${APPROVAL_TTL_MINUTES} minutes.${others}`;
  const brand = emailBrandFromTenant(o.tenant);
  let whatsapp: { phone: string; body: string; url: string | null } | null = null;
  for (const a of approvers) {
    let url: string | null = null;
    try {
      const link = await issueFillApproveLink({ id: o.id, tenantId: o.tenantId, clientId: o.clientId, createdAt: o.createdAt }, a.loginId);
      url = fillApproveLinkUrl(o.tenant.slug, link.raw);
    } catch (err) {
      logger.warn({ err, orderId, loginId: a.loginId }, "fill_approve_link_failed");
    }
    const body = bodyFor(url);
    if (a.phone && !whatsapp) whatsapp = { phone: a.phone, body, url };
    try {
      await sendEmail({
        to: a.email,
        subject,
        html: notificationEmail({ name: a.name, title, body, moduleLabel: o.tenant.name, brand, action: url ? { label: "Approve or decline", url } : null }),
      });
    } catch (err) {
      // The order is already recorded; the client can still find it in the portal.
      logger.warn({ err, orderId, loginId: a.loginId }, "fill_approval_email_failed");
    }
  }
  const to = whatsapp ? toWhatsAppNumber(whatsapp.phone) : null;
  const adapter = whatsappAdapter();
  if (!whatsapp || !to || !adapter) return;
  try {
    if (!(await isFeatureEnabled(o.tenantId, "whatsapp"))) return;
    await adapter.sendText(to, whatsappText(`Approve a fill: ${o.vehicle.plateNumber}`, `${title}.\n${whatsapp.body}${whatsapp.url ? `\n${whatsapp.url}` : ""}`));
  } catch (err) {
    logger.warn({ err, orderId }, "fill_approval_whatsapp_failed");
  }
}

async function load(tenantId: string, orderId: string) {
  const o = await prisma.clientFuelOrder.findFirst({ where: { id: orderId, tenantId }, select: orderSelect });
  if (!o) throw new DomainError(404, "not_found", "Fuel order not found.");
  return o;
}

const expired = (o: { createdAt: Date; decidedAt: Date | null }, now: Date) =>
  now.getTime() - (o.decidedAt ?? o.createdAt).getTime() > APPROVAL_TTL_MINUTES * 60_000;

/** The client admin approves or declines (from the client portal). */
/** `actorId`: the login that decided (account id or member id, COM-003); defaults to the account. */
export async function decideFill(input: { tenantId: string; clientId: string; orderId: string; approve: boolean; note?: string; now?: Date; actorId?: string }) {
  const now = input.now ?? new Date();
  const o = await load(input.tenantId, input.orderId);
  if (o.clientId !== input.clientId) throw new DomainError(404, "not_found", "Fuel order not found.");
  const action: FillAction = input.approve ? "approve" : "decline";
  if (input.approve && expired(o, now)) throw new DomainError(409, "invalid_transition", "This request has expired. Ask the station to send it again.");
  const to = fillMachine.next(o.status as FillStatus, action);
  return prisma.$transaction(async (tx) => {
    const n = await tx.clientFuelOrder.updateMany({ where: { id: o.id, status: o.status }, data: { status: to, decidedAt: now, decisionNote: input.note?.trim() || null } });
    if (!n.count) throw new DomainError(409, "invalid_transition", "Someone else has just acted on this fill.");
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action, fromState: o.status, toState: to, actorId: input.actorId ?? input.clientId, reason: input.note?.trim() || null });
    // R2-3: the first decision wins; the other approvers' links stop working.
    await closeFillApproveLinks(tx, input.tenantId, o.id, now);
    return { id: o.id, status: to };
  });
}

/** The station pumps an approved fill: the money moves now, on fresh balances. */
export async function dispenseApprovedFill(input: { tenantId: string; orderId: string; actorId: string; now?: Date }) {
  const now = input.now ?? new Date();
  const o = await load(input.tenantId, input.orderId);
  const to = fillMachine.next(o.status as FillStatus, "dispense");
  if (expired(o, now)) throw new DomainError(409, "invalid_transition", "The approval has expired. Cancel this fill and send a new request.");
  return prisma.$transaction(async (tx) => {
    const n = await tx.clientFuelOrder.updateMany({ where: { id: o.id, status: "APPROVED" }, data: { status: to, dispensedAt: now, managerId: input.actorId } });
    if (!n.count) throw new DomainError(409, "invalid_transition", "This fill was already pumped or cancelled.");
    const balanceAfter = await settleFill(tx, {
      tenantId: input.tenantId, clientId: o.clientId, billingModel: o.client.billingModel, orderId: o.id, totalAmount: Number(o.totalAmount),
      description: `${Number(o.liters)}L ${o.productType} @ ₦${Number(o.pricePerLiter)}/L dispensed to ${o.vehicle.plateNumber}${o.client.billingModel === "PREPAID" ? "" : " on credit"} at ${o.station.name} (approved by client)`,
    });
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: "dispense", fromState: "APPROVED", toState: to, actorId: input.actorId, reason: null });
    await enqueue(tx, { type: FILL_DISPENSED_EVENT, tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, payload: { orderId: o.id }, dedupeKey: `fill-receipt:${o.id}` });
    return { id: o.id, status: to, balanceAfter };
  });
}

/** The station cancels a fill that hasn't been pumped (driver left, wrong vehicle…). */
export async function cancelFill(input: { tenantId: string; orderId: string; actorId: string; reason?: string }) {
  if (!input.reason?.trim()) throw new DomainError(400, "remark_required", "Say why the fill is cancelled.");
  const o = await load(input.tenantId, input.orderId);
  const to = fillMachine.next(o.status as FillStatus, "cancel");
  return prisma.$transaction(async (tx) => {
    const n = await tx.clientFuelOrder.updateMany({ where: { id: o.id, status: o.status }, data: { status: to, decisionNote: input.reason!.trim() } });
    if (!n.count) throw new DomainError(409, "invalid_transition", "Someone else has just acted on this fill.");
    await recordTransition(tx, { tenantId: input.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: "cancel", fromState: o.status, toState: to, actorId: input.actorId, reason: input.reason!.trim() });
    await closeFillApproveLinks(tx, input.tenantId, o.id);
    return { id: o.id, status: to };
  });
}

/**
 * COM-002: requests nobody acted on in time. A request waiting for the client
 * longer than APPROVAL_TTL_MINUTES, or approved but not pumped within that
 * window, can no longer be pumped (countedFills already stops counting it), so
 * the job closes it: CANCELLED with an "Expired" note, recorded as an
 * `expire` transition by the system. Cross-tenant, worker-safe, idempotent.
 */
export const FILL_EXPIRED_NOTE = `Expired: not approved and pumped within ${APPROVAL_TTL_MINUTES} minutes.`;
export async function expireStaleApprovals(now = new Date()) {
  const cutoff = new Date(now.getTime() - APPROVAL_TTL_MINUTES * 60_000);
  const stale = await prisma.clientFuelOrder.findMany({
    where: { OR: [{ status: "PENDING_APPROVAL", createdAt: { lte: cutoff } }, { status: "APPROVED", decidedAt: { lte: cutoff } }] },
    select: { id: true, tenantId: true, status: true },
    orderBy: { createdAt: "asc" },
    take: 2_000,
  });
  let expired = 0;
  for (const o of stale) {
    const done = await prisma.$transaction(async (tx) => {
      // Guarded by the status read above: a fill pumped or declined meanwhile is left alone.
      const n = await tx.clientFuelOrder.updateMany({ where: { id: o.id, status: o.status }, data: { status: "CANCELLED", decisionNote: FILL_EXPIRED_NOTE } });
      if (!n.count) return false;
      await recordTransition(tx, { tenantId: o.tenantId, aggregateType: "ClientFuelOrder", aggregateId: o.id, action: "expire", fromState: o.status, toState: "CANCELLED", actorId: "system:fill-expiry", reason: FILL_EXPIRED_NOTE });
      await closeFillApproveLinks(tx, o.tenantId, o.id, now);
      return true;
    });
    if (done) expired++;
  }
  return { expired };
}
