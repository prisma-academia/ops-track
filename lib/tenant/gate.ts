import { DomainError } from "@/lib/api/domain-error";
import { parseTenantSettings } from "./settings";

/**
 * TEN-001: what a tenant's status and platform switches allow, checked on
 * every API request (guards) and at login. Pages already redirect; APIs did
 * not, so a suspended or maintenance-locked workspace kept working for
 * anyone with a live session or the mobile app.
 */
export type Surface = "admin" | "client";
export type GateTenant = { status: string; settingsJson: unknown };

export function gateDecision(tenant: GateTenant, surface: Surface): DomainError | null {
  if (tenant.status !== "ACTIVE") {
    return new DomainError(403, "tenant_blocked", tenant.status === "ARCHIVED" ? "This workspace has been closed." : "This workspace is suspended. Contact the workspace owner or support.");
  }
  const settings = parseTenantSettings(tenant.settingsJson);
  if (settings.maintenanceMode) return new DomainError(503, "maintenance_mode", settings.maintenanceMessage);
  if (surface === "client" && !settings.allowClientPortal) {
    return new DomainError(403, "portal_disabled", "The customer portal isn't available for this workspace.");
  }
  return null;
}

export function assertTenantOpen(tenant: GateTenant, surface: Surface) {
  const err = gateDecision(tenant, surface);
  if (err) throw err;
}
