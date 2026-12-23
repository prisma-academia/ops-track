-- STN-013 generators and the power log per station (additive)
-- CreateEnum
CREATE TYPE "GeneratorStatus" AS ENUM ('ACTIVE', 'RETIRED');

-- CreateEnum
CREATE TYPE "GeneratorFuel" AS ENUM ('DIESEL', 'PETROL', 'GAS');

-- CreateEnum
CREATE TYPE "GeneratorLogKind" AS ENUM ('RUN', 'REFUEL', 'READING');

-- CreateEnum
CREATE TYPE "GeneratorRunReason" AS ENUM ('GRID_OUTAGE', 'SCHEDULED', 'TEST', 'MAINTENANCE', 'OTHER');

-- CreateTable
CREATE TABLE "generators" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "ratingKva" DECIMAL(8,2),
    "fuel" "GeneratorFuel" NOT NULL DEFAULT 'DIESEL',
    "expectedLitresPerHour" DECIMAL(8,2),
    "status" "GeneratorStatus" NOT NULL DEFAULT 'ACTIVE',
    "lastHourMeter" DECIMAL(12,2),
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "retiredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generators_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generator_logs" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "generatorId" TEXT NOT NULL,
    "kind" "GeneratorLogKind" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "hourMeterStart" DECIMAL(12,2),
    "hourMeterEnd" DECIMAL(12,2),
    "hours" DECIMAL(8,2),
    "hoursFromMeter" BOOLEAN,
    "reason" "GeneratorRunReason",
    "litres" DECIMAL(10,2),
    "unitPrice" DECIMAL(10,2),
    "amount" DECIMAL(18,2),
    "expenseId" TEXT,
    "meterResetReason" TEXT,
    "note" TEXT,
    "recordedById" TEXT NOT NULL,
    "endedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "generator_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "generators_tenantId_stationId_idx" ON "generators"("tenantId", "stationId");

-- CreateIndex
CREATE UNIQUE INDEX "generators_stationId_name_key" ON "generators"("stationId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "generator_logs_expenseId_key" ON "generator_logs"("expenseId");

-- CreateIndex
CREATE INDEX "generator_logs_tenantId_stationId_startedAt_idx" ON "generator_logs"("tenantId", "stationId", "startedAt");

-- CreateIndex
CREATE INDEX "generator_logs_generatorId_startedAt_idx" ON "generator_logs"("generatorId", "startedAt");

-- AddForeignKey
ALTER TABLE "generators" ADD CONSTRAINT "generators_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generators" ADD CONSTRAINT "generators_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generator_logs" ADD CONSTRAINT "generator_logs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generator_logs" ADD CONSTRAINT "generator_logs_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generator_logs" ADD CONSTRAINT "generator_logs_generatorId_fkey" FOREIGN KEY ("generatorId") REFERENCES "generators"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "generator_logs" ADD CONSTRAINT "generator_logs_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

