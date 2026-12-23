-- DM-008: station-day and tenant-day KPI read models
-- CreateTable
CREATE TABLE "kpi_station_day" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "stationId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "productType" TEXT NOT NULL,
    "litresSold" DECIMAL(18,3) NOT NULL,
    "salesAmount" DECIMAL(18,2) NOT NULL,
    "dipMinusMeter" DECIMAL(18,3) NOT NULL,
    "dayStatus" "StationDayStatus" NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_station_day_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_tenant_day" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "litresSold" DECIMAL(18,3) NOT NULL,
    "salesAmount" DECIMAL(18,2) NOT NULL,
    "expectedCash" DECIMAL(18,2) NOT NULL,
    "tendered" DECIMAL(18,2) NOT NULL,
    "shortOver" DECIMAL(18,2) NOT NULL,
    "stationsReporting" INTEGER NOT NULL,
    "stationsApproved" INTEGER NOT NULL,
    "exceptionsRaised" INTEGER NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "kpi_tenant_day_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "kpi_station_day_tenantId_businessDate_idx" ON "kpi_station_day"("tenantId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_station_day_stationId_businessDate_productType_key" ON "kpi_station_day"("stationId", "businessDate", "productType");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_tenant_day_tenantId_businessDate_key" ON "kpi_tenant_day"("tenantId", "businessDate");

-- AddForeignKey
ALTER TABLE "kpi_station_day" ADD CONSTRAINT "kpi_station_day_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_station_day" ADD CONSTRAINT "kpi_station_day_stationId_fkey" FOREIGN KEY ("stationId") REFERENCES "stations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_tenant_day" ADD CONSTRAINT "kpi_tenant_day_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

