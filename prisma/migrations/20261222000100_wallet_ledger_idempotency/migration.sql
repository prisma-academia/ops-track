-- SEC-009: wallet ledger idempotency + postpaid debt settlement.
-- Pre-check (must return 0 rows, otherwise de-duplicate first):
--   SELECT "tenantId", reference, type, count(*) FROM client_wallet_ledgers
--   WHERE reference IS NOT NULL GROUP BY 1,2,3 HAVING count(*) > 1;

-- AlterEnum
ALTER TYPE "ClientWalletLedgerType" ADD VALUE 'DEBT_SETTLEMENT';

-- CreateIndex
CREATE UNIQUE INDEX "client_wallet_ledgers_tenantId_reference_type_key" ON "client_wallet_ledgers"("tenantId", "reference", "type");
