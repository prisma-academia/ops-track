-- FIN-007/008/009/010: bank statement reconciliation, POS terminal register, client transfer codes, accounting export codes. Additive only.
-- CreateEnum
CREATE TYPE "BankStatementLineStatus" AS ENUM ('UNMATCHED', 'MATCHED', 'IGNORED');

-- CreateEnum
CREATE TYPE "BankMatchKind" AS ENUM ('LODGEMENT', 'POS_SETTLEMENT', 'TRANSFER', 'CLIENT_PAYMENT', 'OTHER');

-- AlterTable
ALTER TABLE "Client" ADD COLUMN     "paymentCode" TEXT;

-- AlterTable
ALTER TABLE "ledger_accounts" ADD COLUMN     "externalCode" TEXT;

-- CreateTable
CREATE TABLE "pos_terminals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "terminalId" TEXT NOT NULL,
    "label" TEXT,
    "acquirer" TEXT,
    "settlementLagDays" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_terminals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statements" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "format" TEXT NOT NULL DEFAULT 'CSV',
    "periodFrom" DATE,
    "periodTo" DATE,
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "duplicateCount" INTEGER NOT NULL DEFAULT 0,
    "importedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank_statement_lines" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "statementId" TEXT NOT NULL,
    "bankAccountId" TEXT NOT NULL,
    "valueDate" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "reference" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "balance" DECIMAL(18,2),
    "fingerprint" TEXT NOT NULL,
    "status" "BankStatementLineStatus" NOT NULL DEFAULT 'UNMATCHED',
    "matchKind" "BankMatchKind",
    "matchTargetType" TEXT,
    "matchTargetId" TEXT,
    "matchDetail" JSONB,
    "matchConfidence" INTEGER,
    "matchedById" TEXT,
    "matchedAt" TIMESTAMP(3),
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_terminals_tenantId_stationId_idx" ON "pos_terminals"("tenantId", "stationId");

-- CreateIndex
CREATE INDEX "pos_terminals_bankAccountId_idx" ON "pos_terminals"("bankAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "pos_terminals_tenantId_terminalId_key" ON "pos_terminals"("tenantId", "terminalId");

-- CreateIndex
CREATE INDEX "bank_statements_tenantId_bankAccountId_createdAt_idx" ON "bank_statements"("tenantId", "bankAccountId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statements_tenantId_bankAccountId_fileHash_key" ON "bank_statements"("tenantId", "bankAccountId", "fileHash");

-- CreateIndex
CREATE INDEX "bank_statement_lines_tenantId_bankAccountId_status_valueDat_idx" ON "bank_statement_lines"("tenantId", "bankAccountId", "status", "valueDate");

-- CreateIndex
CREATE INDEX "bank_statement_lines_statementId_idx" ON "bank_statement_lines"("statementId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_tenantId_bankAccountId_fingerprint_key" ON "bank_statement_lines"("tenantId", "bankAccountId", "fingerprint");

-- CreateIndex
CREATE UNIQUE INDEX "bank_statement_lines_tenantId_matchTargetType_matchTargetId_key" ON "bank_statement_lines"("tenantId", "matchTargetType", "matchTargetId");

-- CreateIndex
CREATE UNIQUE INDEX "Client_tenantId_paymentCode_key" ON "Client"("tenantId", "paymentCode");

-- AddForeignKey
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statements" ADD CONSTRAINT "bank_statements_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_statementId_fkey" FOREIGN KEY ("statementId") REFERENCES "bank_statements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_bankAccountId_fkey" FOREIGN KEY ("bankAccountId") REFERENCES "bank_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

