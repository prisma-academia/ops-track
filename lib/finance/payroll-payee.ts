import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/errors";
import type { TenantActor } from "@/lib/auth/permissions";
import { validateStationAccess } from "@/lib/station/station-activity";

/** Ensures payee is active, tenant-scoped, and assigned to the station (payroll only). */
export async function assertStationPayrollPayee(params: {
  tenantId: string;
  stationId: string;
  payeeUserId: string;
  actor?: TenantActor;
}) {
  if (params.actor) {
    await validateStationAccess(params.actor, params.stationId);
  }

  const payee = await prisma.tenantUser.findFirst({
    where: {
      id: params.payeeUserId,
      tenantId: params.tenantId,
      status: "ACTIVE",
      stations: { some: { id: params.stationId } },
    },
    select: { id: true, firstName: true, lastName: true, email: true },
  });

  if (!payee) {
    throw new DomainError(
      400,
      "invalid_payee",
      "Payee must be an active staff member assigned to this station.",
    );
  }

  return payee;
}

export function formatPayeeName(user: {
  firstName?: string | null;
  lastName?: string | null;
  email: string;
}) {
  const name = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return name || user.email;
}