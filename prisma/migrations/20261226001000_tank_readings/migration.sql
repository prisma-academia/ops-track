-- STN-002: one row per physical tank reading (TankSession v2 tank sheet)
-- CreateEnum
CREATE TYPE "TankReadingKind" AS ENUM ('OPENING', 'INTERIM', 'CLOSING', 'ROUTINE');

-- CreateTable
CREATE TABLE "tank_readings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "tankId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "kind" "TankReadingKind" NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "liters" DECIMAL(12,2) NOT NULL,
    "dipCm" DECIMAL(8,2),
    "waterCm" DECIMAL(8,2),
    "waterLiters" DECIMAL(12,2),
    "temperatureC" DECIMAL(5,2),
    "liters15" DECIMAL(12,2),
    "strappingChartId" TEXT,
    "recordedById" TEXT,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tank_readings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tank_readings_tenantId_stationId_businessDate_idx" ON "tank_readings"("tenantId", "stationId", "businessDate");

-- CreateIndex
CREATE INDEX "tank_readings_tankId_recordedAt_idx" ON "tank_readings"("tankId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "tank_readings_sourceType_sourceId_key" ON "tank_readings"("sourceType", "sourceId");

-- AddForeignKey
ALTER TABLE "tank_readings" ADD CONSTRAINT "tank_readings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tank_readings" ADD CONSTRAINT "tank_readings_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tank_readings" ADD CONSTRAINT "tank_readings_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "tanks"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: readings already recorded as session openings, closings and routine dips.
-- Business date in Africa/Lagos, the default tenant time zone (DM-001).
INSERT INTO "tank_readings" ("id", "tenantId", "stationId", "tankId", "businessDate", "kind", "sourceType", "sourceId", "liters", "recordedAt", "updatedAt")
SELECT gen_random_uuid()::text, s."tenantId", s."stationId", s."tankId", (s."openedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date,
       'OPENING', 'DippingSession', s."id", s."openingLiters", s."openedAt", CURRENT_TIMESTAMP
FROM "dipping_sessions" s
ON CONFLICT ("sourceType", "sourceId") DO NOTHING;

INSERT INTO "tank_readings" ("id", "tenantId", "stationId", "tankId", "businessDate", "kind", "sourceType", "sourceId", "liters", "recordedAt", "updatedAt")
SELECT gen_random_uuid()::text, c."tenantId", s."stationId", s."tankId", (c."recordedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date,
       CASE WHEN c."reason" = 'END_OF_DAY' THEN 'CLOSING' ELSE 'INTERIM' END::"TankReadingKind", 'DippingClosing', c."id", c."closingLiters", c."recordedAt", CURRENT_TIMESTAMP
FROM "dipping_closings" c JOIN "dipping_sessions" s ON s."id" = c."sessionId"
ON CONFLICT ("sourceType", "sourceId") DO NOTHING;

INSERT INTO "tank_readings" ("id", "tenantId", "stationId", "tankId", "businessDate", "kind", "sourceType", "sourceId", "liters", "dipCm", "waterCm", "waterLiters", "temperatureC", "liters15", "strappingChartId", "recordedAt", "updatedAt")
SELECT gen_random_uuid()::text, d."tenantId", t."stationId", d."tankId", (d."recordedAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date,
       CASE WHEN d."dippingType" = 'OPENING' THEN 'OPENING' WHEN d."dippingType" = 'CLOSING' THEN 'CLOSING' ELSE 'ROUTINE' END::"TankReadingKind",
       'TankDipping', d."id", d."dippingLiters", d."dipCm", d."waterCm", d."waterLiters", d."temperatureC", d."liters15", d."strappingChartId", d."recordedAt", CURRENT_TIMESTAMP
FROM "tank_dippings" d JOIN "tanks" t ON t."id" = d."tankId"
ON CONFLICT ("sourceType", "sourceId") DO NOTHING;
