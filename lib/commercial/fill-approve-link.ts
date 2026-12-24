import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/auth/tokens";
import { audit } from "@/lib/auth/audit";
import { urls } from "@/lib/hosts";
import { APPROVAL_TTL_MINUTES } from "./fuel-authorisation";

/**
 * COM-002 (W5, L14): approve a waiting fill from the message itself. When a
 * fill needs the client's OK, the account login gets a link by e-mail (and
 * WhatsApp through the adapter, D-08). The link:
 *
 *  - is an unguessable token; only its SHA-256 is stored (ActionLink, kind
 *    `client-fill.review`, `userId` = the client account id),
 *  - works once, and only until the request itself expires
 *    (APPROVAL_TTL_MINUTES after it was sent), so a forwarded old message is dead,
 *  - needs no sign-in: the driver is waiting at the pump and the account
 *    owner may be on the road. It can only approve or decline that one fill,
 *    and every fill rule (limits, balance, expiry) still runs when the
 *    station pumps it,
 *  - is dead once the fill was decided another way (portal, station cancel, expiry job).
 *
 * Approvals through the link are recorded as the account owner (actorType
 * CLIENT) with `via: "approve_link"` in the audit entry.
 */

export const FILL_LINK_KIND = "client-fill.review";
/** The page the link opens (public on the client host, see proxy PUBLIC_CLIENT). */
export const FILL_LINK_PATH = "/auth/approve-fill";

export function fillApproveLinkUrl(tenantSlug: string, rawToken: string) {
  return urls.tenant(tenantSlug, `${FILL_LINK_PATH}?token=${encodeURIComponent(rawToken)}`);
}

/** A new one-time link for a fill waiting for the client. Returns the raw token (never stored). */
export async function issueFillApproveLink(order: { id: string; tenantId: string; clientId: string; createdAt: Date }) {
  const raw = newOpaqueToken();
  const expiresAt = new Date(order.createdAt.getTime() + APPROVAL_TTL_MINUTES * 60_000);
  await prisma.actionLink.create({
    data: { tenantId: order.tenantId, userId: order.clientId, kind: FILL_LINK_KIND, targetId: order.id, tokenHash: hashOpaqueToken(raw), expiresAt },
  });
  return { raw, expiresAt };
}

export type FillLinkView = {
  state: "open" | "used" | "expired" | "decided";
  fill: {
    id: string;
    status: string;
    plateNumber: string;
    driverName: string;
    stationName: string;
    productType: string;
    liters: number;
    pricePerLiter: number;
    totalAmount: number;
    requestedAt: string;
  };
  companyName: string | null;
  expiresAt: string;
};

async function findLink(tenantId: string, rawToken: string) {
  const link = await prisma.actionLink.findUnique({ where: { tokenHash: hashOpaqueToken(rawToken) } });
  if (!link || link.tenantId !== tenantId || link.kind !== FILL_LINK_KIND) return null;
  return link;
}

async function loadFill(tenantId: string, clientId: string, orderId: string) {
  return prisma.clientFuelOrder.findFirst({
    where: { id: orderId, tenantId, clientId },
    select: {
      id: true, status: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, createdAt: true,
      vehicle: { select: { plateNumber: true } }, driver: { select: { fullName: true } }, station: { select: { name: true } }, client: { select: { companyName: true } },
    },
  });
}

/** What the link is for, or null when it isn't a link of this workspace. Never throws for a bad token. */
export async function peekFillApproveLink(tenantId: string, rawToken: string, now = new Date()): Promise<FillLinkView | null> {
  const link = await findLink(tenantId, rawToken);
  if (!link) return null;
  const o = await loadFill(tenantId, link.userId, link.targetId);
  if (!o) return null;
  const state: FillLinkView["state"] = link.usedAt ? "used" : o.status !== "PENDING_APPROVAL" ? "decided" : link.expiresAt <= now ? "expired" : "open";
  return {
    state,
    fill: {
      id: o.id,
      status: o.status,
      plateNumber: o.vehicle.plateNumber,
      driverName: o.driver.fullName,
      stationName: o.station.name,
      productType: o.productType,
      liters: Number(o.liters),
      pricePerLiter: Number(o.pricePerLiter),
      totalAmount: Number(o.totalAmount),
      requestedAt: o.createdAt.toISOString(),
    },
    companyName: o.client.companyName,
    expiresAt: link.expiresAt.toISOString(),
  };
}

/** Approve or decline through the link: claim it, then the same `decideFill` the portal uses. */
export async function redeemFillApproveLink(
  tenantId: string,
  input: { token: string; approve: boolean; note?: string | null },
  meta: { ip: string | null; userAgent: string | null },
  now = new Date(),
) {
  const link = await findLink(tenantId, input.token);
  if (!link) throw new DomainError(404, "action_link_invalid", "This link isn't valid. Open the fill from your client portal instead.");
  if (link.usedAt) throw new DomainError(409, "action_link_used", "This link has already been used.");
  if (link.expiresAt <= now) throw new DomainError(410, "action_link_expired", "This request has expired. Ask the station to send it again.");
  const o = await loadFill(tenantId, link.userId, link.targetId);
  if (!o) throw new DomainError(404, "action_link_invalid", "The fill behind this link no longer exists.");
  if (o.status !== "PENDING_APPROVAL") throw new DomainError(409, "action_link_decided", "This fill has already been decided.");

  // Claim the link first: two taps (or two phones) act once.
  const outcome = input.approve ? "APPROVED" : "DECLINED";
  const claimed = await prisma.actionLink.updateMany({ where: { id: link.id, usedAt: null }, data: { usedAt: now, outcome } });
  if (!claimed.count) throw new DomainError(409, "action_link_used", "This link has already been used.");
  // Loaded lazily: fill-approval imports this module to send the link.
  const { decideFill } = await import("./fill-approval");
  let result: { id: string; status: string };
  try {
    result = await decideFill({ tenantId, clientId: link.userId, orderId: o.id, approve: input.approve, note: input.note ?? undefined, now });
  } catch (err) {
    await prisma.actionLink.updateMany({ where: { id: link.id, usedAt: now }, data: { usedAt: null, outcome: null } });
    throw err;
  }
  await audit({
    actorType: "CLIENT",
    actorId: link.userId,
    action: input.approve ? "client.fuel_order.approved" : "client.fuel_order.declined",
    tenantId,
    targetType: "ClientFuelOrder",
    targetId: o.id,
    after: { status: result.status, via: "approve_link", linkId: link.id } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return result;
}
