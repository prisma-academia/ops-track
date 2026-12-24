-- Q13 (CON-012 / TEN-004): audit rows keep the workspace id after a workspace is
-- hard-deleted. The ON DELETE SET NULL foreign key would blank tenantId (and the
-- audit_immutable trigger only allowed that inside an audit purge). Dropping the
-- constraint leaves every existing value as it is; the index on
-- ("tenantId", "createdAt") stays for filtering.
ALTER TABLE "ActivityLog" DROP CONSTRAINT IF EXISTS "ActivityLog_tenantId_fkey";

-- Q4 (CON-012 / TEN-004): invoices kept after a workspace is deleted may keep
-- the buyer's TIN when the console retention policy says tax rules need it.
ALTER TABLE "retained_billing_invoices" ADD COLUMN "buyerTin" TEXT;
