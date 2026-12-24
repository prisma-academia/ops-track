import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { hashPassword, recordPassword, validatePolicy } from "@/lib/auth/password";
import { revokeAllSessionsForUser } from "@/lib/auth/session";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { urls } from "@/lib/hosts";
import { logger } from "@/lib/logger";
import type { TransporterRole } from "@/lib/auth/transporter-actor";

/**
 * FLT-012 (US-10.3): the people at a transporter company who can sign in to
 * the transporter portal. Same pattern as client team members (COM-003):
 * invited by e-mail with a one-time set-password link (72 hours, only the
 * hash stored), a role each, switched off rather than deleted. Fleet staff
 * invite the first person; a portal ADMIN can then invite the rest.
 */

export const INVITE_TTL_HOURS = 72;
/** At most this many portal logins per transporter. */
export const MAX_TRANSPORTER_MEMBERS = 25;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const normalEmail = (e: string) => e.trim().toLowerCase();

export type TransporterMemberView = {
  id: string;
  email: string;
  fullName: string;
  phone: string | null;
  role: TransporterRole;
  status: "INVITED" | "ACTIVE" | "DISABLED";
  inviteExpiresAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
};

const SELECT = { id: true, email: true, fullName: true, phone: true, role: true, status: true, inviteExpiresAt: true, lastLoginAt: true, createdAt: true } as const;

type Row = { id: string; email: string; fullName: string; phone: string | null; role: TransporterRole; status: TransporterMemberView["status"]; inviteExpiresAt: Date | null; lastLoginAt: Date | null; createdAt: Date };

function view(m: Row): TransporterMemberView {
  return { ...m, inviteExpiresAt: m.inviteExpiresAt?.toISOString() ?? null, lastLoginAt: m.lastLoginAt?.toISOString() ?? null, createdAt: m.createdAt.toISOString() };
}

/** Who is doing it: fleet staff (TenantUser id) or a portal admin (member id, who can't change themselves). */
export type MemberManager = { tenantId: string; transporterId: string; byId: string; selfMemberId: string | null };

async function transporterOf(tenantId: string, transporterId: string) {
  const t = await prisma.transporter.findFirst({ where: { id: transporterId, tenantId }, select: { id: true, name: true } });
  if (!t) throw new DomainError(404, "not_found", "Transporter not found.");
  return t;
}

export async function listTransporterMembers(tenantId: string, transporterId: string): Promise<TransporterMemberView[]> {
  await transporterOf(tenantId, transporterId);
  const rows = await prisma.transporterMember.findMany({ where: { tenantId, transporterId }, select: SELECT, orderBy: [{ status: "asc" }, { createdAt: "asc" }] });
  return rows.map(view);
}

function newLinkToken(now: Date) {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256(token), expiresAt: new Date(now.getTime() + INVITE_TTL_HOURS * 3_600_000) };
}

/** The address of the portal's set-password page on the workspace host. */
export function portalLink(slug: string, path: string) {
  return urls.tenant(slug, path);
}

async function sendSetPasswordLink(tenantId: string, member: { email: string; fullName: string }, token: string, kind: "invite" | "reset", transporterName: string) {
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return;
    const link = portalLink(tenant.slug, `/partner/accept-invite?token=${encodeURIComponent(token)}`);
    const title = kind === "invite" ? `${tenant.name} added you to its transporter portal` : `Set a new password for the ${tenant.name} transporter portal`;
    const body =
      kind === "invite"
        ? `You can now see ${transporterName}'s trucks, trips, settlements and statements with ${tenant.name}, and answer trip offers.\nSet your password to sign in. The link works once and expires in ${INVITE_TTL_HOURS} hours.`
        : `A new set-password link for the ${tenant.name} transporter portal (${transporterName}).\nThe link works once and expires in ${INVITE_TTL_HOURS} hours. If you didn't expect this, tell ${tenant.name}.`;
    await sendEmail({
      to: member.email,
      subject: title,
      html: notificationEmail({ name: member.fullName, title, body, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant), action: { label: "Set my password", url: link } }),
    });
  } catch (err) {
    logger.warn({ err, tenantId }, "transporter_member_link_email_failed");
  }
}

export async function inviteTransporterMember(by: MemberManager, input: { email: string; fullName: string; phone?: string | null; role: TransporterRole }, now = new Date()) {
  const t = await transporterOf(by.tenantId, by.transporterId);
  const email = normalEmail(input.email);
  const [taken, count] = await Promise.all([
    prisma.transporterMember.findFirst({ where: { tenantId: by.tenantId, email }, select: { id: true } }),
    prisma.transporterMember.count({ where: { tenantId: by.tenantId, transporterId: by.transporterId, status: { not: "DISABLED" } } }),
  ]);
  if (taken) throw new DomainError(409, "member_email_taken", "That e-mail already has a transporter portal login in this workspace. Use another address.");
  if (count >= MAX_TRANSPORTER_MEMBERS) throw new DomainError(409, "member_limit_reached", `A transporter can have up to ${MAX_TRANSPORTER_MEMBERS} portal logins. Switch someone off first.`);
  const link = newLinkToken(now);
  const member = await prisma.transporterMember.create({
    data: {
      tenantId: by.tenantId,
      transporterId: by.transporterId,
      email,
      fullName: input.fullName.trim(),
      phone: input.phone?.trim() || null,
      role: input.role,
      status: "INVITED",
      inviteTokenHash: link.hash,
      inviteExpiresAt: link.expiresAt,
      invitedById: by.byId,
    },
    select: SELECT,
  });
  await sendSetPasswordLink(by.tenantId, member, link.token, "invite", t.name);
  return view(member);
}

async function ownMember(by: MemberManager, memberId: string) {
  const m = await prisma.transporterMember.findFirst({ where: { id: memberId, tenantId: by.tenantId, transporterId: by.transporterId }, select: SELECT });
  if (!m) throw new DomainError(404, "not_found", "That person has no portal login for this transporter.");
  return m;
}

/** Change a login's role or switch it on or off. A portal admin can't change their own. */
export async function updateTransporterMember(by: MemberManager, memberId: string, input: { role?: TransporterRole; active?: boolean }) {
  const before = await ownMember(by, memberId);
  if (by.selfMemberId === memberId) throw new DomainError(409, "self_forbidden", "You can't change your own role or switch off your own login. Ask another admin.");
  const data: { role?: TransporterRole; status?: "ACTIVE" | "INVITED" | "DISABLED" } = {};
  if (input.role) data.role = input.role;
  if (input.active === false) data.status = "DISABLED";
  if (input.active === true && before.status === "DISABLED") {
    const full = await prisma.transporterMember.findUniqueOrThrow({ where: { id: memberId }, select: { passwordHash: true } });
    data.status = full.passwordHash ? "ACTIVE" : "INVITED";
  }
  const after = await prisma.transporterMember.update({ where: { id: memberId }, data, select: SELECT });
  if (data.status === "DISABLED" || (data.role && data.role !== before.role)) await revokeAllSessionsForUser("TRANSPORTER", memberId);
  return { before: view(before), after: view(after) };
}

/** A fresh set-password link: re-sends an invite, or lets an active login set a new password. */
export async function resendTransporterMemberLink(by: MemberManager, memberId: string, now = new Date()) {
  const m = await ownMember(by, memberId);
  if (m.status === "DISABLED") throw new DomainError(400, "invalid_state", "This login is switched off. Switch it on first.");
  const t = await transporterOf(by.tenantId, by.transporterId);
  const link = newLinkToken(now);
  await prisma.transporterMember.update({ where: { id: memberId }, data: { inviteTokenHash: link.hash, inviteExpiresAt: link.expiresAt } });
  await sendSetPasswordLink(by.tenantId, m, link.token, m.status === "INVITED" ? "invite" : "reset", t.name);
  return view({ ...m, inviteExpiresAt: link.expiresAt });
}

/**
 * FLT-012 follow-up: "forgot password" on the portal sign-in page. When the
 * e-mail belongs to a usable login of this workspace (active or still
 * invited, its transporter active), a fresh set-password link is e-mailed
 * (the same one-time 72-hour link staff and portal admins send). The caller
 * always answers "sent", so the page does not tell who has a login.
 */
export async function requestTransporterPasswordReset(tenantId: string, email: string, now = new Date()): Promise<{ memberId: string } | null> {
  const m = await prisma.transporterMember.findUnique({
    where: { tenantId_email: { tenantId, email: normalEmail(email) } },
    select: { ...SELECT, transporter: { select: { name: true, isActive: true, status: true } } },
  });
  if (!m || m.status === "DISABLED" || !m.transporter.isActive || m.transporter.status !== "ACTIVE") return null;
  const link = newLinkToken(now);
  await prisma.transporterMember.update({ where: { id: m.id }, data: { inviteTokenHash: link.hash, inviteExpiresAt: link.expiresAt } });
  await sendSetPasswordLink(tenantId, m, link.token, m.status === "INVITED" ? "invite" : "reset", m.transporter.name);
  return { memberId: m.id };
}

/** Who a set-password link is for, without using it. */
export async function peekTransporterInvite(tenantId: string, token: string, now = new Date()) {
  const m = await prisma.transporterMember.findUnique({
    where: { inviteTokenHash: sha256(token) },
    select: { tenantId: true, email: true, fullName: true, status: true, inviteExpiresAt: true, transporter: { select: { name: true } } },
  });
  if (!m || m.tenantId !== tenantId || m.status === "DISABLED" || !m.inviteExpiresAt || m.inviteExpiresAt < now) return null;
  return { email: m.email, fullName: m.fullName, transporterName: m.transporter.name };
}

/** Use a set-password link: sets the password, activates the login, ends older sessions. Single use. */
export async function acceptTransporterInvite(tenantId: string, token: string, password: string, now = new Date()) {
  const m = await prisma.transporterMember.findUnique({ where: { inviteTokenHash: sha256(token) }, select: { id: true, tenantId: true, status: true, inviteExpiresAt: true, email: true } });
  if (!m || m.tenantId !== tenantId || m.status === "DISABLED" || !m.inviteExpiresAt || m.inviteExpiresAt < now) {
    throw new DomainError(400, "invite_invalid", "This link has expired or was already used. Ask for a new one.");
  }
  const policy = validatePolicy(password);
  if (!policy.ok) throw new DomainError(400, "weak_password", policy.reason);
  const passwordHash = await hashPassword(password);
  const claimed = await prisma.transporterMember.updateMany({
    where: { id: m.id, inviteTokenHash: sha256(token) },
    data: { passwordHash, status: "ACTIVE", inviteTokenHash: null, inviteExpiresAt: null, failedLoginAttempts: 0, lockedUntil: null },
  });
  if (!claimed.count) throw new DomainError(400, "invite_invalid", "This link was already used. Sign in, or ask for a new one.");
  await recordPassword("TRANSPORTER", m.id, passwordHash);
  await revokeAllSessionsForUser("TRANSPORTER", m.id);
  return { memberId: m.id, email: m.email };
}
