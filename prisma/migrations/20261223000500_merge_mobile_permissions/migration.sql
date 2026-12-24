-- D-70 / ID-001: one permission catalogue for web and mobile.
-- Rewrites stored mobile.tenant.* grants onto the canonical tenant.* keys
-- (lib/auth/permission-merge.ts holds the same mapping in code). Anyone who
-- held any mobile grant also keeps the reads it used to unlock.
CREATE OR REPLACE FUNCTION opstrack_merge_mobile_permissions(keys TEXT[]) RETURNS TEXT[] AS $$
  WITH map(old_key, new_key) AS (VALUES
    ('mobile.tenant.dippings:read', 'tenant.dippings:read'),
    ('mobile.tenant.dippings:write', 'tenant.dippings:read'), ('mobile.tenant.dippings:write', 'tenant.dippings:write'),
    ('mobile.tenant.reports:read', 'tenant.reports:read'),
    ('mobile.tenant.reports:write', 'tenant.reports:read'), ('mobile.tenant.reports:write', 'tenant.reports:write'),
    ('mobile.tenant.shifts:read', 'tenant.shifts:read'),
    ('mobile.tenant.shifts:write', 'tenant.shifts:read'), ('mobile.tenant.shifts:write', 'tenant.shifts:write'),
    ('mobile.tenant.expenses:read', 'tenant.expenses:read'),
    ('mobile.tenant.expenses:write', 'tenant.expenses:read'), ('mobile.tenant.expenses:write', 'tenant.expenses:write'),
    ('mobile.tenant.tickets:read', 'tenant.tickets:read'),
    ('mobile.tenant.tickets:write', 'tenant.tickets:read'), ('mobile.tenant.tickets:write', 'tenant.tickets:write'),
    ('mobile.tenant.attendants:read', 'tenant.attendants:read'),
    ('mobile.tenant.attendants:write', 'tenant.attendants:read'), ('mobile.tenant.attendants:write', 'tenant.attendants:write'),
    ('mobile.tenant.waybills:read', 'tenant.waybills:read'),
    ('mobile.tenant.waybills:write', 'tenant.waybills:read'), ('mobile.tenant.waybills:write', 'tenant.waybills:write'),
    ('mobile.tenant.notifications:read', 'tenant.notifications:read'),
    ('mobile.tenant.station-info:update', 'tenant.station-info:update')
  ),
  given AS (SELECT unnest(COALESCE(keys, ARRAY[]::TEXT[])) AS k),
  merged AS (
    SELECT k FROM given WHERE k NOT LIKE 'mobile.tenant.%'
    UNION SELECT m.new_key FROM given g JOIN map m ON m.old_key = g.k
    UNION SELECT x FROM unnest(ARRAY['tenant.stations:read', 'tenant.prices:read', 'tenant.bank-accounts:read', 'tenant.clients:read']) AS x
      WHERE EXISTS (SELECT 1 FROM given WHERE k LIKE 'mobile.tenant.%')
  )
  SELECT COALESCE(array_agg(k ORDER BY k), ARRAY[]::TEXT[]) FROM merged;
$$ LANGUAGE sql IMMUTABLE;

UPDATE "TenantUser"
SET "stationPermissions" = opstrack_merge_mobile_permissions("stationPermissions")
WHERE EXISTS (SELECT 1 FROM unnest("stationPermissions") p WHERE p LIKE 'mobile.tenant.%');

UPDATE "TenantUser"
SET "stationPermissions" = opstrack_merge_mobile_permissions("stationPermissions" || ARRAY(SELECT p FROM unnest("fleetPermissions") p WHERE p LIKE 'mobile.tenant.%')),
    "fleetPermissions" = ARRAY(SELECT p FROM unnest("fleetPermissions") p WHERE p NOT LIKE 'mobile.tenant.%')
WHERE EXISTS (SELECT 1 FROM unnest("fleetPermissions") p WHERE p LIKE 'mobile.tenant.%');

UPDATE "RoleTemplate"
SET "permissions" = opstrack_merge_mobile_permissions("permissions")
WHERE EXISTS (SELECT 1 FROM unnest("permissions") p WHERE p LIKE 'mobile.tenant.%');
