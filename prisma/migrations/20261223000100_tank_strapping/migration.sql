-- STN-002: tank strapping charts; dips in cm with water and temperature
-- AlterTable
ALTER TABLE "tank_dippings" ADD COLUMN     "dipCm" DECIMAL(8,2),
ADD COLUMN     "liters15" DECIMAL(12,2),
ADD COLUMN     "strappingChartId" TEXT,
ADD COLUMN     "temperatureC" DECIMAL(5,2),
ADD COLUMN     "waterCm" DECIMAL(8,2),
ADD COLUMN     "waterLiters" DECIMAL(12,2);

-- CreateTable
CREATE TABLE "tank_strapping_charts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tankId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "points" JSONB NOT NULL,
    "maxCm" DECIMAL(8,2) NOT NULL,
    "maxLiters" DECIMAL(12,2) NOT NULL,
    "sourceName" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tank_strapping_charts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "tank_strapping_charts_tenantId_idx" ON "tank_strapping_charts"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "tank_strapping_charts_tankId_version_key" ON "tank_strapping_charts"("tankId", "version");

-- AddForeignKey
ALTER TABLE "tank_strapping_charts" ADD CONSTRAINT "tank_strapping_charts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tank_strapping_charts" ADD CONSTRAINT "tank_strapping_charts_tankId_fkey" FOREIGN KEY ("tankId") REFERENCES "tanks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

