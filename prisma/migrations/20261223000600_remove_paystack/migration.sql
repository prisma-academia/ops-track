-- D-06: Paystack removed. Client payments are recorded by staff; the ledger
-- type and invoice reference keep their data under provider-neutral names.
ALTER TYPE "ClientWalletLedgerType" RENAME VALUE 'PAYSTACK_DEPOSIT' TO 'DEPOSIT';
ALTER TABLE "client_invoices" RENAME COLUMN "paystackRef" TO "paymentRef";
