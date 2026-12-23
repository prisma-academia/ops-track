-- DM-002: double-entry ledger (accounts, journals, lines), numbering, and
-- database-enforced balance, immutability and period lock.
-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'REVENUE', 'EXPENSE');

-- CreateEnum
CREATE TYPE "JournalStatus" AS ENUM ('POSTED', 'REVERSED');

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "LedgerAccountType" NOT NULL,
    "subtype" TEXT,
    "parentId" TEXT,
    "stationId" TEXT,
    "bankAccountId" TEXT,
    "partyType" TEXT,
    "partyId" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "isControl" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journals" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "businessDate" DATE NOT NULL,
    "period" TEXT NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT,
    "description" TEXT NOT NULL,
    "status" "JournalStatus" NOT NULL DEFAULT 'POSTED',
    "reversalOfId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "journalId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "accountId" TEXT NOT NULL,
    "debit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "stationId" TEXT,
    "tripId" TEXT,
    "orderId" TEXT,
    "partyType" TEXT,
    "partyId" TEXT,
    "productCode" TEXT,
    "litres" DECIMAL(14,3),
    "memo" TEXT,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_counters" (
    "tenantId" TEXT NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "journal_counters_pkey" PRIMARY KEY ("tenantId")
);

-- CreateIndex
CREATE INDEX "ledger_accounts_tenantId_type_idx" ON "ledger_accounts"("tenantId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_tenantId_code_key" ON "ledger_accounts"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "journals_reversalOfId_key" ON "journals"("reversalOfId");

-- CreateIndex
CREATE INDEX "journals_tenantId_businessDate_idx" ON "journals"("tenantId", "businessDate");

-- CreateIndex
CREATE INDEX "journals_tenantId_sourceType_sourceId_idx" ON "journals"("tenantId", "sourceType", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "journals_tenantId_number_key" ON "journals"("tenantId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "journals_tenantId_idempotencyKey_key" ON "journals"("tenantId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "journal_lines_tenantId_accountId_idx" ON "journal_lines"("tenantId", "accountId");

-- CreateIndex
CREATE INDEX "journal_lines_accountId_idx" ON "journal_lines"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "journal_lines_journalId_lineNo_key" ON "journal_lines"("journalId", "lineNo");

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journals" ADD CONSTRAINT "journals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journals" ADD CONSTRAINT "journals_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "journals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "journals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_counters" ADD CONSTRAINT "journal_counters_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── DM-002: ledger integrity enforced by the database ──────────────────────

-- A line is a debit or a credit: never negative, exactly one side non-zero.
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_one_side"
  CHECK ("debit" >= 0 AND "credit" >= 0 AND (("debit" = 0) <> ("credit" = 0)));
ALTER TABLE "journals" ADD CONSTRAINT "journals_period_matches_date"
  CHECK ("period" = to_char("businessDate", 'YYYY-MM'));
ALTER TABLE "journals" ADD CONSTRAINT "journals_number_positive" CHECK ("number" > 0);

-- Σ debit = Σ credit per journal, at least two lines, every line and account
-- in the journal's tenant. Deferred: checked at commit, after all lines exist.
CREATE FUNCTION "ledger_check_journal"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  j_id text;
  j_tenant text;
  d numeric;
  c numeric;
  n integer;
  foreign_rows integer;
BEGIN
  IF TG_TABLE_NAME = 'journals' THEN j_id := NEW."id"; ELSE j_id := NEW."journalId"; END IF;
  SELECT "tenantId" INTO j_tenant FROM "journals" WHERE "id" = j_id;
  IF j_tenant IS NULL THEN RETURN NULL; END IF;
  SELECT coalesce(sum("debit"), 0), coalesce(sum("credit"), 0), count(*) INTO d, c, n
    FROM "journal_lines" WHERE "journalId" = j_id;
  IF n < 2 THEN
    RAISE EXCEPTION 'ledger_unbalanced: journal % has % line(s); it needs a debit and a credit', j_id, n USING ERRCODE = '23514';
  END IF;
  IF d <> c THEN
    RAISE EXCEPTION 'ledger_unbalanced: journal % debits % <> credits %', j_id, d, c USING ERRCODE = '23514';
  END IF;
  SELECT count(*) INTO foreign_rows
    FROM "journal_lines" l JOIN "ledger_accounts" a ON a."id" = l."accountId"
    WHERE l."journalId" = j_id AND (l."tenantId" <> j_tenant OR a."tenantId" <> j_tenant);
  IF foreign_rows > 0 THEN
    RAISE EXCEPTION 'ledger_cross_tenant: journal % has lines or accounts of another tenant', j_id USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "journals_balanced" AFTER INSERT ON "journals"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_check_journal"();
CREATE CONSTRAINT TRIGGER "journal_lines_balanced" AFTER INSERT ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "ledger_check_journal"();

-- Posted journals and their lines never change. The one allowed update is a
-- journal's status POSTED → REVERSED (when its reversal is posted). Deleting a
-- whole tenant's ledger needs `SET LOCAL opstrack.ledger_purge = 'on'` in the
-- same transaction (tenant deletion, TEN-004).
CREATE FUNCTION "ledger_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('opstrack.ledger_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  -- Nested: a journal_lines row has no "status", so it must not be referenced for lines.
  IF TG_TABLE_NAME = 'journals' AND TG_OP = 'UPDATE' THEN
    IF OLD."status" = 'POSTED' AND NEW."status" = 'REVERSED'
       AND (NEW."id", NEW."tenantId", NEW."number", NEW."businessDate", NEW."period", NEW."sourceType",
            NEW."sourceId", NEW."description", NEW."reversalOfId", NEW."idempotencyKey", NEW."createdById", NEW."createdAt")
           IS NOT DISTINCT FROM
           (OLD."id", OLD."tenantId", OLD."number", OLD."businessDate", OLD."period", OLD."sourceType",
            OLD."sourceId", OLD."description", OLD."reversalOfId", OLD."idempotencyKey", OLD."createdById", OLD."createdAt") THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'ledger_immutable: % on % is not allowed; post a reversal instead', TG_OP, TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "journals_immutable" BEFORE UPDATE OR DELETE ON "journals"
  FOR EACH ROW EXECUTE FUNCTION "ledger_immutable"();
CREATE TRIGGER "journal_lines_immutable" BEFORE UPDATE OR DELETE ON "journal_lines"
  FOR EACH ROW EXECUTE FUNCTION "ledger_immutable"();

-- A closed accounting period accepts no journals (FIN-005 closes months).
CREATE FUNCTION "ledger_period_open"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "accounting_periods"
             WHERE "tenantId" = NEW."tenantId" AND "period" = NEW."period" AND "status" = 'CLOSED') THEN
    RAISE EXCEPTION 'period_closed: % is closed for accounting', NEW."period" USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "journals_period_open" BEFORE INSERT ON "journals"
  FOR EACH ROW EXECUTE FUNCTION "ledger_period_open"();

-- Runtime role: no UPDATE/DELETE on the ledger at all (only where the role exists).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'opstrack_app') THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON "journal_lines" FROM opstrack_app;
    REVOKE DELETE, TRUNCATE ON "journals" FROM opstrack_app;
  END IF;
END;
$$;
