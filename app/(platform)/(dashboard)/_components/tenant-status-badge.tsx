import { StatusBadge } from "@/components/ds";

/**
 * A tenant's lifecycle status, on the shared badge (UX-002): active, suspended
 * (a warning, it can be lifted), archived, pending deletion (CON-003).
 */
export function TenantStatusBadge({ status }: { status: string }) {
  const known = status === "ACTIVE" || status === "SUSPENDED" || status === "PENDING_DELETION" ? status : "ARCHIVED";
  return <StatusBadge status={known} tone={known === "SUSPENDED" ? "warning" : known === "PENDING_DELETION" ? "danger" : undefined} />;
}
