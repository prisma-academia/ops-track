-- Q5 (ID-005): two-step sign-in policy per workspace (owners required by default; staff optional).
ALTER TABLE "Tenant" ADD COLUMN "staffMfaPolicy" TEXT NOT NULL DEFAULT 'owners';
