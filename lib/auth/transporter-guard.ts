import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { enterContext } from "@/lib/db/tenant-context";
import { getSession, readSessionToken } from "@/lib/auth/session";
import { loadTenantGate } from "@/lib/tenant/gate-cache";
import { assertTenantOpen } from "@/lib/tenant/gate";
import { assertModuleInPlan } from "@/lib/tenant/entitlements";
import { tenantAccess, writePolicyFor } from "@/lib/billing/access";
import { globalMaintenance } from "@/lib/ops/flags";
import { DomainError } from "@/lib/api/domain-error";
import { transporterCan, type TransporterActor, type TransporterCapability, type TransporterRole } from "@/lib/auth/transporter-actor";

/**
 * FLT-012: resolve a TRANSPORTER session's login. Null when the login, its
 * transporter or the workspace's fleet module is not usable. Call with the
 * tenant-client context already bound.
 */
export async function resolveTransporterLogin(userId: string, tenantId: string): Promise<TransporterActor | null> {
  const member = await prisma.transporterMember.findUnique({
    where: { id: userId },
    select: { id: true, tenantId: true, status: true, role: true, transporter: { select: { id: true, tenantId: true, status: true, isActive: true } } },
  });
  if (!member || member.status !== "ACTIVE" || member.tenantId !== tenantId) return null;
  const t = member.transporter;
  if (t.tenantId !== tenantId || !t.isActive || t.status !== "ACTIVE") return null;
  return { kind: "transporter", userId: member.id, tenantId, transporterId: t.id, role: member.role as TransporterRole };
}

/** The workspace must be open and run the fleet module (the portal is part of it). */
async function assertFleetWorkspace(tenantId: string) {
  const tenant = await loadTenantGate(tenantId);
  if (!tenant) throw new DomainError(401, "unauthorized", "Authentication required.");
  assertTenantOpen(tenant, "admin", { maintenanceMessage: await globalMaintenance() });
  if (!tenant.activeModules.includes("FLEET")) throw new DomainError(403, "module_disabled", "The transporter portal isn't available for this workspace.");
  await assertModuleInPlan(tenantId, "FLEET");
  return tenant;
}

/**
 * FLT-012: the API guard for the transporter portal. `can` limits the route
 * to the roles allowed that capability; reads pass none.
 */
export async function requireTransporterActor(can?: TransporterCapability): Promise<TransporterActor> {
  const session = await getSession(await readSessionToken("TRANSPORTER"));
  if (!session || session.userType !== "TRANSPORTER" || !session.tenantId) {
    throw new DomainError(401, "unauthorized", "Authentication required.");
  }
  enterContext({ mode: "tenant-client", tenantId: session.tenantId });
  const tenant = await assertFleetWorkspace(session.tenantId);
  const actor = await resolveTransporterLogin(session.userId, session.tenantId);
  if (!actor) throw new DomainError(401, "unauthorized", "Your portal login is switched off or no longer exists.");
  if (can && !transporterCan(actor, can)) {
    throw new DomainError(403, "transporter_role_forbidden", "Your role can't do this. Ask your company's portal admin.");
  }
  const writePolicy = writePolicyFor(await tenantAccess(session.tenantId), !!tenant.readOnlyAt);
  if (writePolicy) enterContext({ mode: "tenant-client", tenantId: session.tenantId, writePolicy });
  return actor;
}

/** FLT-012: the page guard; anything wrong sends the person to the portal sign-in. */
export async function requireTransporterPage(): Promise<TransporterActor> {
  const session = await getSession(await readSessionToken("TRANSPORTER"));
  if (!session || session.userType !== "TRANSPORTER" || !session.tenantId) redirect("/partner/login");
  enterContext({ mode: "tenant-client", tenantId: session.tenantId });
  const actor = await resolveTransporterLogin(session.userId, session.tenantId);
  if (!actor) redirect("/partner/login");
  return actor;
}

/** For the sign-in page: a live portal session goes straight to the portal. */
export async function redirectTransporterIfSignedIn(): Promise<void> {
  const session = await getSession(await readSessionToken("TRANSPORTER"));
  if (session?.userType !== "TRANSPORTER" || session.scope !== "FULL" || !session.tenantId) return;
  // Only a login that still works goes on; a switched-off one stays here (no redirect loop).
  enterContext({ mode: "tenant-client", tenantId: session.tenantId });
  if (await resolveTransporterLogin(session.userId, session.tenantId)) redirect("/partner");
}
