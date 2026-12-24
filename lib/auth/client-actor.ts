import { prisma } from "@/lib/db/client";
import type { ClientActor } from "@/lib/auth/permissions";

/**
 * COM-003: a CLIENT session belongs either to the account's own login
 * (session.userId is the client id) or to a team member (session.userId is
 * the member id). Both resolve to the same account; members carry their
 * role. Returns null when the login or the account is not usable. Call with
 * the tenant-client context already bound.
 */
export async function resolveClientLogin(userId: string, tenantId: string): Promise<{ actor: ClientActor; client: { id: string; status: string; tenantId: string } } | null> {
  const client = await prisma.client.findUnique({ where: { id: userId }, select: { id: true, status: true, tenantId: true } });
  if (client) {
    if (client.status !== "ACTIVE" || client.tenantId !== tenantId) return null;
    return { client, actor: { kind: "client", clientId: client.id, tenantId: client.tenantId, memberId: null, role: "OWNER", loginId: client.id } };
  }
  const member = await prisma.clientMember.findUnique({
    where: { id: userId },
    select: { id: true, role: true, status: true, tenantId: true, client: { select: { id: true, status: true, tenantId: true } } },
  });
  if (!member || member.status !== "ACTIVE" || member.tenantId !== tenantId) return null;
  if (member.client.status !== "ACTIVE" || member.client.tenantId !== tenantId) return null;
  return {
    client: member.client,
    actor: { kind: "client", clientId: member.client.id, tenantId, memberId: member.id, role: member.role, loginId: member.id },
  };
}
