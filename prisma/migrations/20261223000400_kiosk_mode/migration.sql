-- ID-004: kiosk devices and per-device staff PINs
-- AlterTable
ALTER TABLE "devices" ADD COLUMN     "currentUserId" TEXT,
ADD COLUMN     "kioskKeyHash" TEXT,
ADD COLUMN     "kioskStationId" TEXT;

-- CreateTable
CREATE TABLE "kiosk_pins" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pinHash" TEXT NOT NULL,
    "failedAttempts" INTEGER NOT NULL DEFAULT 0,
    "lockedUntil" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kiosk_pins_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kiosk_pins_deviceId_userId_key" ON "kiosk_pins"("deviceId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "devices_kioskKeyHash_key" ON "devices"("kioskKeyHash");

-- AddForeignKey
ALTER TABLE "kiosk_pins" ADD CONSTRAINT "kiosk_pins_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

