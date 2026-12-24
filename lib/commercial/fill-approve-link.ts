import { prisma } from "@/lib/db/client";
import { records } from "@/lib/db/repositories/records";
import { DomainError } from "@/lib/api/domain-error";
import { hashOpaqueToken, newOpaqueToken } from "@/lib/auth/tokens";
import { audit } from "@/lib/auth/audit";
import { CLIENT_CAPABILITIES, type ClientRole } from "@/lib/auth/permissions";
import { urls } from "@/lib/hosts";
import { APPROVAL_TTL_MINUTES } from "./fuel-authorisation";

/**
 * COM-002 (W5, L14): approve a waiting fill from the message itself. When a
 * fill needs the client's OK, every person on the account who may approve
 * fills (R2-3: the account login and each active member whose role has the
 * `approve` capability) gets their own link by e-mail; the account login also
 * by WhatsApp through the adapter (D-08). Each link:
 *
 *  - is an unguessable token; only its SHA-256 is stored (ActionLink, kind
 *    `client-fill.review`, `userId` = the login it was sent to: the client
 *    account id for the owner, else the ClientMember id),
 *  - works once, and only until the request itself expires
 *    (APPROVAL_TTL_MINUTES after it was sent), so a forwarded old message is dead,
 *  - needs no sign-in: the driver is waiting at the pump and the approver
 *    may be on the road. It can only approve or decline that one fill,
 *    and every fill rule (limits, balance, expiry) still runs when the
 *    station pumps it,
 *  - stops working once the fill is decided by anyone (another person's
 *    link, the portal, a station cancel, the expiry job): the first decision
 *    wins and the other links of that fill are closed as SUPERSEDED,
 *  - stops working when its member is switched off or loses the approve right.
 *
 * Decisions through a link are audited as that login (actorType CLIENT,
 * actorId = the account id or the member id) with `via: "approve_link"`.
 */

export const FILL_LINK_KIND = "client-fill.review";
/** The page the link opens (public on the client host, see proxy PUBLIC_CLIENT). */
export const FILL_LINK_PATH = "/auth/approve-fill";
/** Outcome stored on the other links of a fill once someone decided it. */
export const FILL_LINK_SUPERSEDED = "SUPERSEDED";

const APPROVE_ROLES = CLIENT_CAPABILITIES.approve as readonly ClientRole[];
type MemberRole = Exclude<ClientRole, "OWNER">;
const MEMBER_APPROVE_ROLES = APPROVE_ROLES.filter((r): r is MemberRole => r !== "OWNER");

export function fillApproveLinkUrl(tenantSlug: string, rawToken: string) {
  return urls.tenant(tenantSlug, `${FILL_LINK_PATH}?token=${encodeURIComponent(rawToken)}`);
}

export type FillApprover = {
  /** The login the link belongs to: the client account id (owner) or a member id. */
  loginId: string;
  memberId: string | null;
  role: ClientRole;
  email: string;
  name: string;
  /** Only the account login has a phone today (members carry none). */
  phone: string | null;
};

/** R2-3: everyone on the account who may approve fills now: the account login and active members with the approve right. */
export async function fillApprovers(tenantId: string, clientId: string): Promise<FillApprover[]> {
  const client = await records.client(clientId, { id: true, email: true, phone: true, companyName: true, firstName: true });
  if (!client) return [];
  const members = MEMBER_APPROVE_ROLES.length
    ? await prisma.clientMember.findMany({
        where: { tenantId, clientId, status: "ACTIVE", role: { in: MEMBER_APPROVE_ROLES } },
        select: { id: true, email: true, fullName: true, role: true },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const out: FillApprover[] = [];
  if (APPROVE_ROLES.includes("OWNER")) {
    out.push({ loginId: client.id, memberId: null, role: "OWNER", email: client.email, name: client.companyName || client.firstName || "there", phone: client.phone ?? null });
  }
  const seen = new Set(out.map((a) => a.email.toLowerCase()));
  for (const m of members) {
    if (seen.has(m.email.toLowerCase())) continue;
    seen.add(m.email.toLowerCase());
    out.push({ loginId: m.id, memberId: m.id, role: m.role, email: m.email, name: m.fullName, phone: null });
  }
  return out;
}

/** A new one-time link for one approver of a waiting fill. Returns the raw token (never stored). */
export async function issueFillApproveLink(order: { id: string; tenantId: string; clientId: string; createdAt: Date }, loginId: string = order.clientId) {
  const raw = newOpaqueToken();
  const expiresAt = new Date(order.createdAt.getTime() + APPROVAL_TTL_MINUTES * 60_000);
  await prisma.actionLink.create({
    data: { tenantId: order.tenantId, userId: loginId, kind: FILL_LINK_KIND, targetId: order.id, tokenHash: hashOpaqueToken(raw), expiresAt },
  });
  return { raw, expiresAt };
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/**
 * R2-3: the first decision wins. Closes every still-open link of the fill
 * (a link being redeemed is already claimed). Call inside the transaction
 * that decides, cancels or expires the fill.
 */
export async function closeFillApproveLinks(tx: Tx, tenantId: string, orderId: string, now = new Date()) {
  await tx.actionLink.updateMany({ where: { tenantId, kind: FILL_LINK_KIND, targetId: orderId, usedAt: null }, data: { usedAt: now, outcome: FILL_LINK_SUPERSEDED } });
}

/** Who holds the link, if they may still approve: the account login, or an active member whose role has the approve right. */
async function linkHolder(tenantId: string, clientId: string, loginId: string): Promise<{ name: string | null; memberId: string | null } | null> {
  if (loginId === clientId) return APPROVE_ROLES.includes("OWNER") ? { name: null, memberId: null } : null;
  const m = await prisma.clientMember.findFirst({ where: { id: loginId, tenantId, clientId }, select: { id: true, fullName: true, role: true, status: true } });
  if (!m || m.status !== "ACTIVE" || !APPROVE_ROLES.includes(m.role)) return null;
  return { name: m.fullName, memberId: m.id };
}

export type FillLinkView = {
  /** `revoked`: the member was switched off or lost the approve right since the link was sent. */
  state: "open" | "used" | "expired" | "decided" | "revoked";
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
  /** The team member the link was sent to (null for the account's own login). */
  sentTo: string | null;
  expiresAt: string;
};

async function findLink(tenantId: string, rawToken: string) {
  const link = await prisma.actionLink.findUnique({ where: { tokenHash: hashOpaqueToken(rawToken) } });
  if (!link || link.tenantId !== tenantId || link.kind !== FILL_LINK_KIND) return null;
  return link;
}

async function loadFill(tenantId: string, orderId: string) {
  return prisma.clientFuelOrder.findFirst({
    where: { id: orderId, tenantId },
    select: {
      id: true, clientId: true, status: true, productType: true, liters: true, pricePerLiter: true, totalAmount: true, createdAt: true,
      vehicle: { select: { plateNumber: true } }, driver: { select: { fullName: true } }, station: { select: { name: true } }, client: { select: { companyName: true } },
    },
  });
}

/** What the link is for, or null when it isn't a link of this workspace. Never throws for a bad token. */
export async function peekFillApproveLink(tenantId: string, rawToken: string, now = new Date()): Promise<FillLinkView | null> {
  const link = await findLink(tenantId, rawToken);
  if (!link) return null;
  const o = await loadFill(tenantId, link.targetId);
  if (!o) return null;
  const holder = await linkHolder(tenantId, o.clientId, link.userId);
  const state: FillLinkView["state"] =
    link.outcome === FILL_LINK_SUPERSEDED ? "decided"
    : link.usedAt ? "used"
    : o.status !== "PENDING_APPROVAL" ? "decided"
    : link.expiresAt <= now ? "expired"
    : !holder ? "revoked"
    : "open";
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
    sentTo: holder?.name ?? null,
    expiresAt: link.expiresAt.toISOString(),
  };
}

/** Approve or decline through the link: claim it, then the same `decideFill` the portal uses (which closes the other links). */
export async function redeemFillApproveLink(
  tenantId: string,
  input: { token: string; approve: boolean; note?: string | null },
  meta: { ip: string | null; userAgent: string | null },
  now = new Date(),
) {
  const link = await findLink(tenantId, input.token);
  if (!link) throw new DomainError(404, "action_link_invalid", "This link isn't valid. Open the fill from your client portal instead.");
  if (link.outcome === FILL_LINK_SUPERSEDED) throw new DomainError(409, "action_link_decided", "Someone on your account has already decided this fill.");
  if (link.usedAt) throw new DomainError(409, "action_link_used", "This link has already been used.");
  if (link.expiresAt <= now) throw new DomainError(410, "action_link_expired", "This request has expired. Ask the station to send it again.");
  const o = await loadFill(tenantId, link.targetId);
  if (!o) throw new DomainError(404, "action_link_invalid", "The fill behind this link no longer exists.");
  if (o.status !== "PENDING_APPROVAL") throw new DomainError(409, "action_link_decided", "This fill has already been decided.");
  const holder = await linkHolder(tenantId, o.clientId, link.userId);
  if (!holder) throw new DomainError(403, "client_role_forbidden", "You can no longer approve fills on this account. Ask your account admin.");

  // Claim the link first: two taps (or two phones) act once.
  const outcome = input.approve ? "APPROVED" : "DECLINED";
  const claimed = await prisma.actionLink.updateMany({ where: { id: link.id, usedAt: null }, data: { usedAt: now, outcome } });
  if (!claimed.count) throw new DomainError(409, "action_link_used", "This link has already been used.");
  // Loaded lazily: fill-approval imports this module to send the link.
  const { decideFill } = await import("./fill-approval");
  let result: { id: string; status: string };
  try {
    result = await decideFill({ tenantId, clientId: o.clientId, orderId: o.id, approve: input.approve, note: input.note ?? undefined, now, actorId: link.userId });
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
    after: { status: result.status, via: "approve_link", linkId: link.id, memberId: holder.memberId } as object,
    ip: meta.ip,
    userAgent: meta.userAgent,
  });
  return result;
}
