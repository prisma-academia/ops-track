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
import type { ClientActor } from "@/lib/auth/permissions";

/**
 * COM-003 (US-11.6): more than one person on a client account. The account's
 * own login stays the owner; members are invited by e-mail with a one-time
 * set-password link and get a role: ADMIN (everything, people included),
 * FINANCE (reads everything, statements and invoices) or VIEWER (read only).
 */

export const MEMBER_ROLES = ["ADMIN", "FINANCE", "VIEWER"] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];
/** How long a set-password link works. */
export const INVITE_TTL_HOURS = 72;
/** At most this many people on one account (owner not counted). */
export const MAX_MEMBERS = 25;
/** How long a self-service "forgot password" link works (shorter than an invite). */
export const FORGOT_TTL_HOURS = 1;

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const normalEmail = (e: string) => e.trim().toLowerCase();

export type MemberView = {
  id: string;
  email: string;
  fullName: string;
  role: MemberRole;
  status: "INVITED" | "ACTIVE" | "DISABLED";
  inviteExpiresAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
};

const SELECT = { id: true, email: true, fullName: true, role: true, status: true, inviteExpiresAt: true, lastLoginAt: true, createdAt: true } as const;

function view(m: { id: string; email: string; fullName: string; role: MemberRole; status: MemberView["status"]; inviteExpiresAt: Date | null; lastLoginAt: Date | null; createdAt: Date }): MemberView {
  return { ...m, inviteExpiresAt: m.inviteExpiresAt?.toISOString() ?? null, lastLoginAt: m.lastLoginAt?.toISOString() ?? null, createdAt: m.createdAt.toISOString() };
}

export async function listMembers(tenantId: string, clientId: string): Promise<MemberView[]> {
  const rows = await prisma.clientMember.findMany({ where: { tenantId, clientId }, select: SELECT, orderBy: [{ status: "asc" }, { createdAt: "asc" }] });
  return rows.map(view);
}

/** A new one-time link token: the raw value goes in the e-mail, only its hash is stored. */
function newLinkToken(now: Date, ttlHours = INVITE_TTL_HOURS) {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: sha256(token), expiresAt: new Date(now.getTime() + ttlHours * 3_600_000) };
}

async function sendSetPasswordLink(tenantId: string, member: { email: string; fullName: string }, token: string, kind: "invite" | "reset" | "forgot", accountName: string) {
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) return;
    const link = urls.tenant(tenant.slug, `/auth/accept-invite?token=${encodeURIComponent(token)}`);
    const title = kind === "invite" ? `You've been added to ${accountName} on ${tenant.name}` : `Set a new password for ${accountName}`;
    const body =
      kind === "invite"
        ? `${accountName} added you to its fuel account with ${tenant.name}. Set your password to sign in to the client portal.\nThe link works once and expires in ${INVITE_TTL_HOURS} hours.`
        : kind === "forgot"
          ? `Someone asked to reset the password of your ${tenant.name} client portal login.\nThe link works once and expires in ${FORGOT_TTL_HOURS} hour. If you didn't ask for this, ignore this e-mail: your password stays the same.`
          : `Your account admin sent you a link to set a new password for the ${tenant.name} client portal.\nThe link works once and expires in ${INVITE_TTL_HOURS} hours. If you didn't expect this, tell your account admin.`;
    await sendEmail({
      to: member.email,
      subject: title,
      html: notificationEmail({ name: member.fullName, title, body, moduleLabel: tenant.name, brand: emailBrandFromTenant(tenant), action: { label: "Set my password", url: link } }),
    });
  } catch (err) {
    logger.warn({ err, tenantId }, "client_member_link_email_failed");
  }
}

async function accountName(clientId: string) {
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: { companyName: true, firstName: true, lastName: true, email: true } });
  return c?.companyName || [c?.firstName, c?.lastName].filter(Boolean).join(" ") || c?.email || "your company";
}

/** One e-mail signs in to one client login in a workspace: the account's own login or a member's. */
export async function emailHasClientLogin(tenantId: string, email: string, exceptClientId?: string): Promise<boolean> {
  const e = normalEmail(email);
  const [client, member] = await Promise.all([
    prisma.client.findFirst({ where: { tenantId, email: e, ...(exceptClientId ? { id: { not: exceptClientId } } : {}) }, select: { id: true } }),
    prisma.clientMember.findFirst({ where: { tenantId, email: e }, select: { id: true } }),
  ]);
  return Boolean(client || member);
}

const ROLE_LABEL: Record<MemberRole, string> = { ADMIN: "Admin", FINANCE: "Finance", VIEWER: "Viewer" };

/**
 * COM-003: tell the account owner (the client's own login e-mail) when someone
 * else adds a person or changes their access. Owners acting themselves get no mail.
 */
async function notifyOwner(actor: ClientActor, change: { kind: "invited" | "role" | "disabled" | "enabled"; member: { email: string; fullName: string; role: MemberRole } }) {
  if (!actor.memberId) return;
  try {
    const [tenant, client, by] = await Promise.all([
      prisma.tenant.findUnique({ where: { id: actor.tenantId } }),
      prisma.client.findUnique({ where: { id: actor.clientId }, select: { email: true, firstName: true, lastName: true, companyName: true } }),
      prisma.clientMember.findUnique({ where: { id: actor.memberId }, select: { fullName: true, email: true } }),
    ]);
    if (!tenant || !client) return;
    const who = `${change.member.fullName} (${change.member.email})`;
    const byName = by ? `${by.fullName} (${by.email})` : "An admin on your account";
    const role = ROLE_LABEL[change.member.role];
    const what = {
      invited: { title: `${change.member.fullName} was invited to your account`, text: `${byName} invited ${who} to your fuel account with ${tenant.name} as ${role}.` },
      role: { title: `${change.member.fullName}'s role changed`, text: `${byName} changed the role of ${who} to ${role}. They were signed out and sign in again with the new access.` },
      disabled: { title: `${change.member.fullName}'s login was switched off`, text: `${byName} switched off the login of ${who}. They can no longer sign in to your account.` },
      enabled: { title: `${change.member.fullName}'s login was switched on`, text: `${byName} switched the login of ${who} back on, as ${role}.` },
    }[change.kind];
    await sendEmail({
      to: client.email,
      subject: what.title,
      html: notificationEmail({
        name: [client.firstName, client.lastName].filter(Boolean).join(" ") || client.companyName,
        title: what.title,
        body: `${what.text}\nIf you didn't expect this, review the people on your account.`,
        moduleLabel: tenant.name,
        brand: emailBrandFromTenant(tenant),
        action: { label: "Open Users", url: urls.tenant(tenant.slug, "/c/users") },
      }),
    });
  } catch (err) {
    logger.warn({ err, tenantId: actor.tenantId }, "client_member_owner_notice_failed");
  }
}

export async function inviteMember(actor: ClientActor, input: { email: string; fullName: string; role: MemberRole }, now = new Date()) {
  const email = normalEmail(input.email);
  const [clientWithEmail, memberWithEmail, count] = await Promise.all([
    prisma.client.findFirst({ where: { tenantId: actor.tenantId, email }, select: { id: true } }),
    prisma.clientMember.findFirst({ where: { tenantId: actor.tenantId, email }, select: { id: true } }),
    prisma.clientMember.count({ where: { tenantId: actor.tenantId, clientId: actor.clientId, status: { not: "DISABLED" } } }),
  ]);
  // One e-mail signs in to one login in a workspace.
  if (clientWithEmail || memberWithEmail) throw new DomainError(409, "member_email_taken", "That e-mail already has a login in this workspace. Use another address.");
  if (count >= MAX_MEMBERS) throw new DomainError(409, "member_limit_reached", `An account can have up to ${MAX_MEMBERS} people. Switch someone off first.`);
  const link = newLinkToken(now);
  const member = await prisma.clientMember.create({
    data: { tenantId: actor.tenantId, clientId: actor.clientId, email, fullName: input.fullName.trim(), role: input.role, status: "INVITED", inviteTokenHash: link.hash, inviteExpiresAt: link.expiresAt, invitedById: actor.loginId },
    select: SELECT,
  });
  await sendSetPasswordLink(actor.tenantId, member, link.token, "invite", await accountName(actor.clientId));
  await notifyOwner(actor, { kind: "invited", member });
  return view(member);
}

async function ownMember(actor: ClientActor, memberId: string) {
  const m = await prisma.clientMember.findFirst({ where: { id: memberId, tenantId: actor.tenantId, clientId: actor.clientId }, select: SELECT });
  if (!m) throw new DomainError(404, "not_found", "That person isn't on this account.");
  return m;
}

/** Change a member's role or switch their login on or off. Nobody changes their own. */
export async function updateMember(actor: ClientActor, memberId: string, input: { role?: MemberRole; active?: boolean }) {
  const before = await ownMember(actor, memberId);
  if (actor.memberId === memberId) throw new DomainError(409, "self_forbidden", "You can't change your own role or switch off your own login. Ask another admin.");
  const data: { role?: MemberRole; status?: "ACTIVE" | "INVITED" | "DISABLED" } = {};
  if (input.role) data.role = input.role;
  if (input.active === false) data.status = "DISABLED";
  if (input.active === true && before.status === "DISABLED") {
    // Back on: a member who never set a password is invited again.
    const full = await prisma.clientMember.findUniqueOrThrow({ where: { id: memberId }, select: { passwordHash: true } });
    data.status = full.passwordHash ? "ACTIVE" : "INVITED";
  }
  const after = await prisma.clientMember.update({ where: { id: memberId }, data, select: SELECT });
  // A role change or switch-off takes effect at once: end their sessions.
  if (data.status === "DISABLED" || (data.role && data.role !== before.role)) await revokeAllSessionsForUser("CLIENT", memberId);
  if (data.status === "DISABLED" && before.status !== "DISABLED") await notifyOwner(actor, { kind: "disabled", member: after });
  else if (data.status && data.status !== "DISABLED" && before.status === "DISABLED") await notifyOwner(actor, { kind: "enabled", member: after });
  else if (data.role && data.role !== before.role) await notifyOwner(actor, { kind: "role", member: after });
  return { before: view(before), after: view(after) };
}

/** A fresh set-password link: re-sends an invite, or lets an active member set a new password. */
export async function resendMemberLink(actor: ClientActor, memberId: string, now = new Date()) {
  const m = await ownMember(actor, memberId);
  if (m.status === "DISABLED") throw new DomainError(409, "invalid_state", "This login is switched off. Switch it on first.");
  const link = newLinkToken(now);
  await prisma.clientMember.update({ where: { id: memberId }, data: { inviteTokenHash: link.hash, inviteExpiresAt: link.expiresAt } });
  await sendSetPasswordLink(actor.tenantId, m, link.token, m.status === "INVITED" ? "invite" : "reset", await accountName(actor.clientId));
  return view({ ...m, inviteExpiresAt: link.expiresAt });
}

/**
 * COM-003: "forgot password" for a member, from the public sign-in page. Only an
 * active member who has set a password before, on an active account, gets a
 * link (a short-lived one); everyone else is ignored so the page never says
 * whether an address has a login. Returns the member id when a link was sent.
 */
export async function requestMemberPasswordReset(tenantId: string, email: string, now = new Date()): Promise<string | null> {
  const m = await prisma.clientMember.findUnique({
    where: { tenantId_email: { tenantId, email: normalEmail(email) } },
    select: { id: true, email: true, fullName: true, status: true, passwordHash: true, clientId: true, client: { select: { status: true } } },
  });
  if (!m || m.status !== "ACTIVE" || !m.passwordHash || m.client.status !== "ACTIVE") return null;
  const link = newLinkToken(now, FORGOT_TTL_HOURS);
  await prisma.clientMember.update({ where: { id: m.id }, data: { inviteTokenHash: link.hash, inviteExpiresAt: link.expiresAt } });
  await sendSetPasswordLink(tenantId, m, link.token, "forgot", await accountName(m.clientId));
  return m.id;
}

/** Who a set-password link is for, without using it (the accept page shows the name). */
export async function peekInvite(tenantId: string, token: string, now = new Date()) {
  const m = await prisma.clientMember.findUnique({ where: { inviteTokenHash: sha256(token) }, select: { tenantId: true, email: true, fullName: true, status: true, inviteExpiresAt: true, client: { select: { companyName: true } } } });
  if (!m || m.tenantId !== tenantId || m.status === "DISABLED" || !m.inviteExpiresAt || m.inviteExpiresAt < now) return null;
  return { email: m.email, fullName: m.fullName, companyName: m.client.companyName };
}

/** Use a set-password link: sets the password, activates the login, ends older sessions. */
export async function acceptInvite(tenantId: string, token: string, password: string, now = new Date()) {
  const m = await prisma.clientMember.findUnique({ where: { inviteTokenHash: sha256(token) }, select: { id: true, tenantId: true, status: true, inviteExpiresAt: true, email: true } });
  if (!m || m.tenantId !== tenantId || m.status === "DISABLED" || !m.inviteExpiresAt || m.inviteExpiresAt < now) {
    throw new DomainError(400, "invite_invalid", "This link has expired or was already used. Ask your account admin to send a new one.");
  }
  const policy = validatePolicy(password);
  if (!policy.ok) throw new DomainError(400, "weak_password", policy.reason);
  const passwordHash = await hashPassword(password);
  // Single use: only the request that still sees this token hash wins.
  const claimed = await prisma.clientMember.updateMany({
    where: { id: m.id, inviteTokenHash: sha256(token) },
    data: { passwordHash, status: "ACTIVE", inviteTokenHash: null, inviteExpiresAt: null, failedLoginAttempts: 0, lockedUntil: null },
  });
  if (!claimed.count) throw new DomainError(400, "invite_invalid", "This link was already used. Sign in, or ask your account admin for a new one.");
  await recordPassword("CLIENT", m.id, passwordHash);
  await revokeAllSessionsForUser("CLIENT", m.id);
  return { memberId: m.id, email: m.email };
}

/** The live workspace behind a tenant host, for the public set-password page. */
export async function activeTenantIdForSlug(slug: string): Promise<string> {
  const tenant = await prisma.tenant.findUnique({ where: { slug }, select: { id: true, status: true } });
  if (!tenant || tenant.status !== "ACTIVE") throw new DomainError(403, "tenant_blocked", "Workspace is not available.");
  return tenant.id;
}
