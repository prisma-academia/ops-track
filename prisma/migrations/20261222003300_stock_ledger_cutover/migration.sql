-- DM-005: stock ledger cut-over. Book stock = sum of book-affecting movements from here on.
-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "affectsBook" BOOLEAN NOT NULL DEFAULT true;


-- Earlier rows were written inconsistently (clamped balances, sales not applied,
-- edited opening rows), so they stay as history but no longer count toward the book.
UPDATE "stock_movements" SET "affectsBook" = false;

-- One opening row per tank carries the current book into the ledger.
INSERT INTO "stock_movements" ("id", "tenantId", "stationId", "tankId", "movementType", "productType", "quantity", "balanceAfter", "referenceType", "notes", "recordedAt", "affectsBook")
SELECT gen_random_uuid()::text, t."tenantId", t."stationId", t."id", 'OPENING_BALANCE', t."productType", t."currentLiters", t."currentLiters", 'LedgerCutover', 'Book stock at ledger cut-over (DM-005)', now(), true
FROM "tanks" t;
