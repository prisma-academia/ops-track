-- SEC-012: idle timeout support. Session ids become token hashes in code (no data change here).
-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "lastSeenAt" TIMESTAMP(3);

