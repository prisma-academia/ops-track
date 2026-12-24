-- ARCH-014 sweep: keep more than one rotated-out webhook secret during the overlap.
ALTER TABLE "webhook_endpoints" ADD COLUMN "olderSecrets" JSONB;
