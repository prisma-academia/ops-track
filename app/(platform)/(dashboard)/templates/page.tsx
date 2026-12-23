import Link from "next/link";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { ensureSystemTemplates, listTemplates } from "@/lib/comms/templates";
import { CHANNEL_LABELS, LOCALE_LABELS, TEMPLATE_LOCALES } from "@/lib/shared/message-template";
import { NewTemplateForm } from "./new-template-form";

/** CON-007: message templates (e-mail, SMS, WhatsApp, in-app) with what is live per language. */
export default async function TemplatesPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  await ensureSystemTemplates();
  const templates = await listTemplates();
  const canWrite = hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  return (
    <div className="space-y-6">
      <PageHeader title="Message templates" />
      <p className="text-sm text-muted-foreground">
        The words OpsTrack sends to customers. Built-in templates start as drafts of the current text: until a version is published, customers keep getting the built-in message. Other languages fall back to English.
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left">
            <tr>
              <th className="px-3 py-2 font-medium">Template</th>
              <th className="px-3 py-2 font-medium">Channel</th>
              <th className="px-3 py-2 font-medium">Live</th>
              <th className="px-3 py-2 font-medium">Drafts</th>
            </tr>
          </thead>
          <tbody>
            {templates.map((t) => (
              <tr key={t.id} className="border-t">
                <td className="px-3 py-2">
                  <Link href={`/templates/${t.id}`} className="font-medium underline-offset-4 hover:underline">
                    {t.name}
                  </Link>
                  <div className="font-mono text-xs text-muted-foreground">{t.key}{t.isSystem ? " · built in" : ""}</div>
                </td>
                <td className="px-3 py-2">{CHANNEL_LABELS[t.channel]}</td>
                <td className="px-3 py-2">
                  {Object.keys(t.live).length === 0 ? (
                    <span className="text-muted-foreground">Built-in text</span>
                  ) : (
                    <div className="flex flex-wrap gap-1">
                      {TEMPLATE_LOCALES.filter((l) => t.live[l]).map((l) => (
                        <Badge key={l} variant="secondary">{LOCALE_LABELS[l]} v{t.live[l]}</Badge>
                      ))}
                    </div>
                  )}
                </td>
                <td className="px-3 py-2 text-muted-foreground">{t.drafts.length ? t.drafts.map((l) => LOCALE_LABELS[l as keyof typeof LOCALE_LABELS] ?? l).join(", ") : "None"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canWrite && <NewTemplateForm />}
    </div>
  );
}
