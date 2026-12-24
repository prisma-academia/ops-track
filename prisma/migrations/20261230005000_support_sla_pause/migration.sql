-- CON-009 (follow-up): pause the resolution SLA while a ticket waits on the requester.
ALTER TABLE "support_tickets" ADD COLUMN "slaPausedAt" TIMESTAMP(3);
ALTER TABLE "support_tickets" ADD COLUMN "slaPausedMs" INTEGER NOT NULL DEFAULT 0;
