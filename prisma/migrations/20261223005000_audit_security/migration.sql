-- CON-012: immutable audit log, impersonation log, data subject request tracker
-- CreateEnum
CREATE TYPE "DsrType" AS ENUM ('EXPORT', 'DELETE');

-- CreateEnum
CREATE TYPE "DsrStatus" AS ENUM ('RECEIVED', 'IN_PROGRESS', 'COMPLETED', 'REJECTED');

-- CreateTable
CREATE TABLE "impersonation_logs" (
    "id" TEXT NOT NULL,
    "platformUserId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "targetUserId" TEXT,
    "reason" TEXT NOT NULL,
    "readOnly" BOOLEAN NOT NULL DEFAULT true,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "endReason" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,

    CONSTRAINT "impersonation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_subject_requests" (
    "id" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "tenantId" TEXT,
    "type" "DsrType" NOT NULL,
    "status" "DsrStatus" NOT NULL DEFAULT 'RECEIVED',
    "subjectName" TEXT NOT NULL,
    "subjectEmail" TEXT,
    "subjectPhone" TEXT,
    "subjectKind" TEXT NOT NULL,
    "subjectRef" TEXT,
    "details" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "identityVerifiedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "outcome" TEXT,
    "createdById" TEXT NOT NULL,
    "assignedToId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "data_subject_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "data_subject_request_actions" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromStatus" "DsrStatus",
    "toStatus" "DsrStatus",
    "note" TEXT,
    "actorId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "data_subject_request_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "impersonation_logs_tenantId_startedAt_idx" ON "impersonation_logs"("tenantId", "startedAt");

-- CreateIndex
CREATE INDEX "impersonation_logs_platformUserId_startedAt_idx" ON "impersonation_logs"("platformUserId", "startedAt");

-- CreateIndex
CREATE UNIQUE INDEX "data_subject_requests_reference_key" ON "data_subject_requests"("reference");

-- CreateIndex
CREATE INDEX "data_subject_requests_status_dueAt_idx" ON "data_subject_requests"("status", "dueAt");

-- CreateIndex
CREATE INDEX "data_subject_requests_tenantId_receivedAt_idx" ON "data_subject_requests"("tenantId", "receivedAt");

-- CreateIndex
CREATE INDEX "data_subject_request_actions_requestId_createdAt_idx" ON "data_subject_request_actions"("requestId", "createdAt");

-- AddForeignKey
ALTER TABLE "data_subject_request_actions" ADD CONSTRAINT "data_subject_request_actions_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "data_subject_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Audit rows never change and are never deleted by the app. The one way out is
-- `SET LOCAL opstrack.audit_purge = 'on'` in the same transaction: tenant deletion
-- (TEN-004, alongside opstrack.ledger_purge) and audit_purge_before() below.
-- Impersonation logs may only be ended once; DSR actions are append-only and
-- requests can't be deleted.
CREATE FUNCTION "audit_immutable"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('opstrack.audit_purge', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'impersonation_logs' AND TG_OP = 'UPDATE' THEN
    IF OLD."endedAt" IS NULL AND NEW."endedAt" IS NOT NULL
       AND (NEW."id", NEW."platformUserId", NEW."tenantId", NEW."targetUserId", NEW."reason", NEW."readOnly",
            NEW."startedAt", NEW."expiresAt", NEW."ip", NEW."userAgent")
           IS NOT DISTINCT FROM
           (OLD."id", OLD."platformUserId", OLD."tenantId", OLD."targetUserId", OLD."reason", OLD."readOnly",
            OLD."startedAt", OLD."expiresAt", OLD."ip", OLD."userAgent") THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_TABLE_NAME = 'data_subject_requests' AND TG_OP = 'UPDATE' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'audit_immutable: % on % is not allowed; audit records are permanent', TG_OP, TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE FUNCTION "audit_no_truncate"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('opstrack.audit_purge', true) = 'on' THEN RETURN NULL; END IF;
  RAISE EXCEPTION 'audit_immutable: TRUNCATE on % is not allowed', TG_TABLE_NAME USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "activity_log_immutable" BEFORE UPDATE OR DELETE ON "ActivityLog"
  FOR EACH ROW EXECUTE FUNCTION "audit_immutable"();
CREATE TRIGGER "activity_log_no_truncate" BEFORE TRUNCATE ON "ActivityLog"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_no_truncate"();
CREATE TRIGGER "impersonation_logs_immutable" BEFORE UPDATE OR DELETE ON "impersonation_logs"
  FOR EACH ROW EXECUTE FUNCTION "audit_immutable"();
CREATE TRIGGER "impersonation_logs_no_truncate" BEFORE TRUNCATE ON "impersonation_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION "audit_no_truncate"();
CREATE TRIGGER "data_subject_requests_no_delete" BEFORE DELETE ON "data_subject_requests"
  FOR EACH ROW EXECUTE FUNCTION "audit_immutable"();
CREATE TRIGGER "data_subject_request_actions_immutable" BEFORE UPDATE OR DELETE ON "data_subject_request_actions"
  FOR EACH ROW EXECUTE FUNCTION "audit_immutable"();

-- Retention (`10` §4: audit 2 years hot): the only sanctioned delete of audit
-- rows. Refuses anything younger than two years. Not scheduled yet: rows must
-- be archived to cold storage first (6 years), which doesn't exist yet.
CREATE FUNCTION "audit_purge_before"(cutoff TIMESTAMP(3)) RETURNS BIGINT LANGUAGE plpgsql AS $$
DECLARE
  n BIGINT;
BEGIN
  IF cutoff > (now() AT TIME ZONE 'UTC') - INTERVAL '2 years' THEN
    RAISE EXCEPTION 'audit_purge_before: audit rows are kept for at least 2 years' USING ERRCODE = '22023';
  END IF;
  PERFORM set_config('opstrack.audit_purge', 'on', true);
  DELETE FROM "ActivityLog" WHERE "createdAt" < cutoff;
  GET DIAGNOSTICS n = ROW_COUNT;
  PERFORM set_config('opstrack.audit_purge', 'off', true);
  RETURN n;
END;
$$;
