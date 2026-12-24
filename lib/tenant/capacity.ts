import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { parseTenantSettings } from "@/lib/tenant/settings";

type CapacityResource = "users" | "stations" | "organizations";

const LABELS: Record<CapacityResource, string> = {
  users: "users",
  stations: "stations",
  organizations: "partner organisations",
};

/**
 * Q22 (owner decision 2026-12-24): the organisations limit means partner
 * (EXTERNAL) organisations. The business's own INTERNAL organisation, created
 * at provisioning, is free and never counts.
 */
export const COUNTED_ORGANIZATION_WHERE = { type: "EXTERNAL" } as const;

export function countCountedOrganizations(tenantId: string): Promise<number> {
  return prisma.organization.count({ where: { tenantId, ...COUNTED_ORGANIZATION_WHERE } });
}

/**
 * Q22 follow-up: the internal organisation is free, so it is capped at one per
 * workspace (otherwise "free" could be repeated). `exceptId` skips the
 * organisation being edited. Throws 409 `internal_organization_exists`.
 */
export async function assertSingleInternalOrganization(tenantId: string, exceptId?: string) {
  const other = await prisma.organization.findFirst({
    where: { tenantId, type: "INTERNAL", ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { name: true },
  });
  if (other) {
    throw new DomainError(
      409,
      "internal_organization_exists",
      `This workspace already has its own organisation (${other.name}). Add the new one as a partner organisation.`,
    );
  }
}

/** Enforce platform-set limits from tenant settings. Throws when the cap is reached. */
export async function assertTenantCapacity(tenantId: string, resource: CapacityResource) {
  const tenant = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { settingsJson: true },
  });
  if (!tenant) throw new DomainError(404, "not_found", "Tenant not found.");

  const settings = parseTenantSettings(tenant.settingsJson);
  const max =
    resource === "users"
      ? settings.maxUsers
      : resource === "stations"
        ? settings.maxStations
        : settings.maxOrganizations;

  const count =
    resource === "users"
      ? await prisma.tenantUser.count({ where: { tenantId } })
      : resource === "stations"
        ? await prisma.station.count({ where: { tenantId } })
        : await countCountedOrganizations(tenantId);

  if (count >= max) {
    throw new DomainError(
      403,
      "capacity_reached",
      `This workspace is limited to ${max} ${LABELS[resource]}. Ask OpsTrack to raise the limit.`,
    );
  }
}
