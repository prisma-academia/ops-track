-- DM-001: widen money amounts to numeric(18,2). Same scale, larger precision:
-- Postgres changes the type without rewriting the tables (binary-coercible).
-- AlterTable
ALTER TABLE "tenant_subscriptions" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "TenantUser" ALTER COLUMN "approvalLimit" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "Client" ALTER COLUMN "creditLimit" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "depositBalance" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "outstandingDebt" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "client_fuel_orders" ALTER COLUMN "totalAmount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "client_wallet_ledgers" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "balanceBefore" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "balanceAfter" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "client_invoices" ALTER COLUMN "totalAmount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "organizations" ALTER COLUMN "outstandingBalance" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "depositBalance" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "sales_logs" ALTER COLUMN "amountPos" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "amountTransfer" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "appliedCredit" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "sales_payments" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "customers" ALTER COLUMN "outstandingBalance" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "depositBalance" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "waybill_allocations" ALTER COLUMN "transportationCost" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "shift_logs" ALTER COLUMN "declaredCash" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "declaredPos" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "declaredTransfer" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "varianceCash" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "expenses" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_trip_incidents" ALTER COLUMN "cost" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "claimAmount" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "recoveredAmount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_trip_settlements" ALTER COLUMN "feeGross" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "deductionsTotal" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "feeNet" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "suppliers" ALTER COLUMN "outstandingBalance" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "depositBalance" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_truck_maintenance_history" ALTER COLUMN "cost" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_orders" ALTER COLUMN "paymentPaid" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_transports" ALTER COLUMN "maintenanceCost" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "totalDeduction" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "netTransportFeePaid" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_transport_loss_logs" ALTER COLUMN "expensesIncurred" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_sales" ALTER COLUMN "totalExpectedAmount" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "paymentReceived" SET DATA TYPE DECIMAL(18,2),
ALTER COLUMN "transportCost" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "fleet_transactions" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "cash_movements" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2);

-- AlterTable
ALTER TABLE "station_day_tenders" ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18,2);

