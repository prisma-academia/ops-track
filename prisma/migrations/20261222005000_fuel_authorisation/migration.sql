-- COM-002: driver checks at the pump and client-admin approval of fills
-- AlterTable
ALTER TABLE "client_drivers" ADD COLUMN     "authSecretEnc" TEXT,
ADD COLUMN     "lastCodeStep" INTEGER,
ADD COLUMN     "pinFailures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "pinLockedUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "client_fuel_orders" ADD COLUMN     "authMethod" TEXT,
ADD COLUMN     "decidedAt" TIMESTAMP(3),
ADD COLUMN     "decisionNote" TEXT,
ADD COLUMN     "dispensedAt" TIMESTAMP(3);


-- Fills already dispensed keep their time.
UPDATE "client_fuel_orders" SET "dispensedAt" = "createdAt" WHERE "status" = 'DISPENSED' AND "dispensedAt" IS NULL;
