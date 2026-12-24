-- COM-005: a separate exception category for client fills recorded offline that broke their allowance or a check. Additive only.
-- ADD VALUE is safe in a transaction on PostgreSQL 12+ as long as the new value is not used in the same transaction.
ALTER TYPE "TicketCategory" ADD VALUE 'OFFLINE_CLIENT_FILL';
