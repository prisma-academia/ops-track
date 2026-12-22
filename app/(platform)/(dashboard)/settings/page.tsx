import { PageHeader, Card } from "@/components/shell";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";

export default async function PlatformSettingsPage() {
  await requirePlatformPage(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  return (
    <div className="space-y-6">
      <PageHeader title="Platform settings" />
      <Card className="p-6 space-y-2">
        <h2 className="text-sm font-semibold">Database backups</h2>
        <p className="text-sm text-muted-foreground">
          Backups run on the server: scheduled PostgreSQL dumps to off-site object storage,
          managed in Dokploy. Downloading a full database dump from the web console has been
          removed because it exposed every tenant&apos;s data through one browser session.
        </p>
      </Card>
      <Card className="p-6">
        <p className="text-sm text-stone-600">
          Other platform-wide settings (feature flags, default tenant template, email templates,
          OTP provider) are managed via environment configuration in this build.
        </p>
      </Card>
    </div>
  );
}
