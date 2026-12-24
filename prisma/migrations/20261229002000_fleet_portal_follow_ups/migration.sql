-- FLT-012 follow-up: remember when a trip offer's expiry reminder went to the transporter's portal logins (once per offer).
-- FLT-011 follow-up: incidents reported from the driver's trip link carry the phone's reference, so a resend records once.
-- Additive only.

-- AlterTable
ALTER TABLE "fleet_transport_invitations" ADD COLUMN     "expiryReminderAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "fleet_trip_incidents" ADD COLUMN     "clientRef" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "fleet_trip_incidents_transportId_clientRef_key" ON "fleet_trip_incidents"("transportId", "clientRef");
