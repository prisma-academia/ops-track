import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { COPY_MAX_IDS, findRestoreTarget, tenantRestoreConfigured } from "@/lib/db/tenant-restore";
import { TenantRestoreConsole } from "./restore-console";

export const dynamic = "force-dynamic";

/**
 * OPS-008: console screen for the tenant-level restore. Pick a workspace,
 * run the dry run (preview per table, then a per-selection dry run), then
 * copy with a reason and the workspace address typed to confirm.
 */
export default async function TenantRestorePage({ searchParams }: { searchParams: Promise<{ tenant?: string | string[] }> }) {
  await requirePlatformPage(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  const raw = (await searchParams).tenant;
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 80) ?? "";
  const target = key ? await findRestoreTarget(key) : null;
  const configured = tenantRestoreConfigured();

  return (
    <div className="space-y-6 p-4 md:p-6">
      <PageHeader title="Restore a workspace from backup" backHref="/operations" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Brings back rows one workspace lost (deleted by mistake) from a restored backup copy, without restoring anyone else. Rows the workspace still has are never changed. Restore the backup into a scratch database first and set
        <code className="mx-1 rounded bg-muted px-1">RESTORE_DRILL_DATABASE_URL</code>
        on the app (runbook docs/runbooks/backup-restore.md §5). Every step is recorded in the audit log.
      </p>

      {!configured ? (
        <Card>
          <CardHeader>
            <CardTitle>No restored copy is set</CardTitle>
            <CardDescription>
              Restore the backup into a scratch database and set RESTORE_DRILL_DATABASE_URL (it must not be the live database). This screen works once it is set.
            </CardDescription>
          </CardHeader>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Workspace</CardTitle>
          <CardDescription>Type the workspace address (slug) or its id.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="get" className="flex flex-wrap items-end gap-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor="restore-tenant">Workspace</Label>
              <Input id="restore-tenant" name="tenant" defaultValue={key} placeholder="e.g. acme-fuels" className="w-72" />
            </div>
            <Button type="submit" variant="outline">
              Find
            </Button>
          </form>
          {key && !target ? <p className="mt-3 text-sm text-destructive">No workspace has that address or id.</p> : null}
          {target ? (
            <p className="mt-3 text-sm">
              <span className="font-medium">{target.name}</span> <span className="text-muted-foreground">({target.slug}, {target.status.toLowerCase()})</span>
            </p>
          ) : null}
        </CardContent>
      </Card>

      {target && configured ? <TenantRestoreConsole key={target.id} tenant={target} maxIds={COPY_MAX_IDS} /> : null}
    </div>
  );
}
