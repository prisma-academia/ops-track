-- NOT-004 / CON-006 follow-up: SMS as a broadcast channel. Additive only.
-- ADD VALUE is safe in a transaction on PostgreSQL 12+ as long as the new value is not used in the same transaction.
ALTER TYPE "CommsBroadcastChannel" ADD VALUE 'SMS';
