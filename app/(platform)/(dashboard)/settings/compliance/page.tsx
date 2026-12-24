import { PageHeader, Card } from "@/components/shell";
import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { complianceSettingsView, workspaceChoices } from "@/lib/platform/settings-compliance";
import { ComplianceForm } from "./compliance-form";

/**
 * Compliance settings (owner request 2026-12-24): the values that wait on an
 * outside confirmation live here instead of in code. Owners change them with
 * a fresh two-step code; every change is in the audit log
 * (`platform_settings.compliance`).
 */
export default async function ComplianceSettingsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  const [settings, workspaces] = await Promise.all([complianceSettingsView(), workspaceChoices()]);
  const by = settings.updatedById
    ? await prisma.platformUser.findFirst({ where: { id: settings.updatedById }, select: { firstName: true, lastName: true, email: true } })
    : null;
  const byName = by ? `${by.firstName ?? ""} ${by.lastName ?? ""}`.trim() || by.email : null;

  return (
    <div className="space-y-6">
      <PageHeader title="Compliance settings" backHref="/settings" />
      <Card className="p-6 space-y-2">
        <p className="text-sm text-muted-foreground">
          Retention, permanent deletion, data request erasure, legal documents, link lifetime, NRS e-invoicing and bank matching. The defaults are what the platform did before these settings existed. Changes apply from now, are kept in the audit log and need a fresh two-step code; only owners can make them.
        </p>
        <p className="text-xs text-muted-foreground">
          {settings.updatedAt ? `Last changed ${new Date(settings.updatedAt).toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" })}${byName ? ` by ${byName}` : ""}.` : "On the defaults: never changed."}
        </p>
      </Card>
      <ComplianceForm initial={settings} workspaces={workspaces} canEdit={actor.isSuperAdmin} />
    </div>
  );
}
