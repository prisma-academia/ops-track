import { notFound } from "next/navigation";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { getTemplate } from "@/lib/comms/templates";
import { DomainError } from "@/lib/api/domain-error";
import { TemplateEditor } from "./template-editor";

/** CON-007: edit, preview, publish and roll back one template, per language. */
export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const { id } = await params;
  const t = await getTemplate(id).catch((e) => {
    if (e instanceof DomainError && e.status === 404) notFound();
    throw e;
  });
  return (
    <div className="space-y-6">
      <PageHeader title={t.name} backHref="/templates" />
      <TemplateEditor
        template={{ id: t.id, key: t.key, channel: t.channel, name: t.name, description: t.description, isSystem: t.isSystem, variables: t.variables }}
        versions={t.versions.map((v) => ({ id: v.id, locale: v.locale, version: v.version, status: v.status, subject: v.subject, title: v.title, body: v.body, note: v.note, publishedAt: v.publishedAt?.toISOString() ?? null, updatedAt: v.updatedAt.toISOString() }))}
        canWrite={hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key)}
      />
    </div>
  );
}
