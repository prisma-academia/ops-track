/**
 * ARCH-003: repositories per aggregate. Build one from a `TenantScope`
 * (`tenantScope()` for reads, `inTenantTransaction()` for writes that must
 * commit together); route handlers call these or a service, never `prisma`.
 *
 *   const repo = fleetNetworkRepo(tenantScope());
 *   const lanes = await repo.listLanes();
 *
 *   await inTenantTransaction(async (scope) => {
 *     const repo = fleetNetworkRepo(scope);
 *     ...
 *   });
 */
export { tenantScope, inTenantTransaction, type TenantScope } from "./scope";
export { fleetNetworkRepo, type FleetNetworkRepo } from "./fleet-network";
export { tenantUsersRepo, type TenantUsersRepo } from "./tenant-users";
export { trucksRepo, TRUCK_SORTS, type TrucksRepo, type TruckListRow } from "./trucks";
export { clientPortalRepo, type ClientPortalRepo } from "./client-portal";
export { clientsRepo, type ClientsRepo } from "./clients";
export { stationDaysRepo, type StationDaysRepo } from "./station-days";
export { stationAssetsRepo, type StationAssetsRepo } from "./station-assets";
export { staffReceivablesRepo, type StaffReceivablesRepo } from "./staff-receivables";
export { billingInvoicesRepo, platformBillingInvoiceForDocument, type BillingInvoiceForDocument } from "./billing-invoices";
export { records, type Records } from "./records";
export { phoneVerificationsRepo, type PhoneVerificationsRepo } from "./phone-verifications";
