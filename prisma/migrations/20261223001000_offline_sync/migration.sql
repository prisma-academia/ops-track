-- ARCH-009: offline sync commands and change log
-- CreateEnum
CREATE TYPE "SyncCommandStatus" AS ENUM ('PROCESSING', 'APPLIED', 'CONFLICT', 'REJECTED');

-- CreateTable
CREATE TABLE "sync_commands" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "clientCommandId" TEXT NOT NULL,
    "deviceId" TEXT,
    "type" TEXT NOT NULL,
    "payloadHash" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "SyncCommandStatus" NOT NULL DEFAULT 'PROCESSING',
    "result" JSONB,
    "actorId" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "sync_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sync_changes" (
    "id" BIGSERIAL NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT,
    "entity" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "op" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sync_changes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sync_commands_tenantId_receivedAt_idx" ON "sync_commands"("tenantId", "receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "sync_commands_tenantId_clientCommandId_key" ON "sync_commands"("tenantId", "clientCommandId");

-- CreateIndex
CREATE INDEX "sync_changes_tenantId_id_idx" ON "sync_changes"("tenantId", "id");

-- CreateIndex
CREATE INDEX "sync_changes_tenantId_stationId_id_idx" ON "sync_changes"("tenantId", "stationId", "id");


-- Change log for GET /sync/changes. Constraint triggers deferred to commit:
-- each writer takes a per-tenant advisory lock before taking ids, and the lock
-- is released only after its rows are visible, so within a tenant the ids are
-- handed out in commit order and a cursor never skips a late commit. At commit
-- no other lock is waited on, so this cannot deadlock with business locks.
CREATE FUNCTION "sync_record_change"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r record;
  op text;
  entity text := TG_ARGV[0];
  station text;
BEGIN
  IF TG_OP = 'DELETE' THEN r := OLD; op := 'delete'; ELSE r := NEW; op := 'upsert'; END IF;
  IF entity = 'nozzle' THEN
    SELECT p."stationId" INTO station FROM "pumps" p WHERE p."id" = r."pumpId";
  ELSIF entity = 'shift' THEN
    SELECT p."stationId" INTO station FROM "nozzles" n JOIN "pumps" p ON p."id" = n."pumpId" WHERE n."id" = r."nozzleId";
  ELSE
    station := r."stationId";
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('sync_changes:' || r."tenantId"));
  INSERT INTO "sync_changes" ("tenantId", "stationId", "entity", "entityId", "op")
    VALUES (r."tenantId", station, entity, r."id", op);
  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER "sync_tanks" AFTER INSERT OR UPDATE OR DELETE ON "tanks"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_record_change"('tank');
CREATE CONSTRAINT TRIGGER "sync_pumps" AFTER INSERT OR UPDATE OR DELETE ON "pumps"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_record_change"('pump');
CREATE CONSTRAINT TRIGGER "sync_nozzles" AFTER INSERT OR UPDATE OR DELETE ON "nozzles"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_record_change"('nozzle');
CREATE CONSTRAINT TRIGGER "sync_price_controls" AFTER INSERT OR UPDATE OR DELETE ON "price_controls"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_record_change"('price');
CREATE CONSTRAINT TRIGGER "sync_station_days" AFTER INSERT OR UPDATE OR DELETE ON "station_days"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_record_change"('station_day');
CREATE CONSTRAINT TRIGGER "sync_shift_logs" AFTER INSERT OR UPDATE OR DELETE ON "shift_logs"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "sync_record_change"('shift');
