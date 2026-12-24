-- ID-007: the role template last applied to a user, per module (copy-at-assignment stays; drift is reported).
ALTER TABLE "TenantUser" ADD COLUMN "stationRoleTemplateId" TEXT;
ALTER TABLE "TenantUser" ADD COLUMN "fleetRoleTemplateId" TEXT;

-- ID-008: support "view as" sessions and the audit rows written in them.
ALTER TABLE "Session" ADD COLUMN "impersonationId" TEXT;
ALTER TABLE "Session" ADD COLUMN "impersonationReadOnly" BOOLEAN;
CREATE INDEX "Session_impersonationId_idx" ON "Session"("impersonationId");

ALTER TABLE "handoff_codes" ADD COLUMN "impersonationId" TEXT;

ALTER TABLE "ActivityLog" ADD COLUMN "impersonationId" TEXT;
CREATE INDEX "ActivityLog_impersonationId_idx" ON "ActivityLog"("impersonationId");

-- ID-007 backfill: the template named in each user's latest apply_role (or invite) audit row
-- (a workspace template wins over a system one with the same name). Users never
-- assigned through a template keep null and are listed as "no template".
UPDATE "TenantUser" u SET "stationRoleTemplateId" = x.rid
FROM (
  SELECT DISTINCT ON (a."targetId") a."targetId" AS uid, r."id" AS rid
  FROM "ActivityLog" a
  JOIN "TenantUser" t ON t."id" = a."targetId"
  JOIN "RoleTemplate" r ON r."name" = a."afterJson"->>'role' AND r."module" = a."module"
    AND r."scope" = 'TENANT' AND (r."tenantId" = t."tenantId" OR r."tenantId" IS NULL)
  WHERE a."action" IN ('tenant_user.apply_role', 'tenant_user.invite') AND a."targetType" = 'TenantUser' AND a."module" = 'STATION'
  ORDER BY a."targetId", a."createdAt" DESC, (r."tenantId" IS NULL)
) x
WHERE u."id" = x.uid;

UPDATE "TenantUser" u SET "fleetRoleTemplateId" = x.rid
FROM (
  SELECT DISTINCT ON (a."targetId") a."targetId" AS uid, r."id" AS rid
  FROM "ActivityLog" a
  JOIN "TenantUser" t ON t."id" = a."targetId"
  JOIN "RoleTemplate" r ON r."name" = a."afterJson"->>'role' AND r."module" = a."module"
    AND r."scope" = 'TENANT' AND (r."tenantId" = t."tenantId" OR r."tenantId" IS NULL)
  WHERE a."action" IN ('tenant_user.apply_role', 'tenant_user.invite') AND a."targetType" = 'TenantUser' AND a."module" = 'FLEET'
  ORDER BY a."targetId", a."createdAt" DESC, (r."tenantId" IS NULL)
) x
WHERE u."id" = x.uid;

-- DM-010: monthly partition upkeep. For a table that has been converted to a
-- range-partitioned table (docs/runbooks/partitioning.md), create this month's
-- partition and the next `months_ahead` ones if missing. A table that is not
-- partitioned yet is left alone (returns 0), so the job is safe to run today.
CREATE FUNCTION "opstrack_ensure_monthly_partitions"(parent REGCLASS, months_ahead INT DEFAULT 3) RETURNS INT LANGUAGE plpgsql AS $$
DECLARE
  created INT := 0;
  strategy "char";
  schema_name TEXT;
  rel_name TEXT;
  month_start DATE;
  part_name TEXT;
BEGIN
  SELECT p.partstrat INTO strategy FROM pg_partitioned_table p WHERE p.partrelid = parent;
  IF strategy IS NULL THEN
    RETURN 0;
  END IF;
  IF strategy <> 'r' THEN
    RAISE EXCEPTION 'opstrack_ensure_monthly_partitions: % is not range partitioned', parent;
  END IF;
  IF months_ahead < 0 OR months_ahead > 24 THEN
    RAISE EXCEPTION 'opstrack_ensure_monthly_partitions: months_ahead must be 0..24';
  END IF;
  SELECT n.nspname, c.relname INTO schema_name, rel_name
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = parent;
  FOR i IN 0..months_ahead LOOP
    month_start := (date_trunc('month', now()) + make_interval(months => i))::date;
    part_name := rel_name || '_p' || to_char(month_start, 'YYYYMM');
    IF to_regclass(format('%I.%I', schema_name, part_name)) IS NULL THEN
      EXECUTE format('CREATE TABLE %I.%I PARTITION OF %s FOR VALUES FROM (%L) TO (%L)',
        schema_name, part_name, parent, month_start, (month_start + INTERVAL '1 month')::date);
      created := created + 1;
    END IF;
  END LOOP;
  RETURN created;
END;
$$;
