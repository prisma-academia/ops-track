import Link from "next/link";
import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { listCampaigns } from "@/lib/comms/broadcasts";
import { BROADCAST_CHANNEL_LABELS, CAMPAIGN_STATUS_LABELS, describeAudience, type BroadcastChannel } from "@/lib/shared/broadcast";
import { NewBroadcastForm } from "./new-broadcast-form";

const when = (d: Date | null) => (d ? d.toLocaleString("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Not set");

/** CON-006: broadcasts by e-mail, WhatsApp, in-app inbox and push, with delivery numbers per campaign. */
export default async function BroadcastsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const canWrite = hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  const [campaigns, templates, plans] = await Promise.all([
    listCampaigns(),
    prisma.commsTemplate.findMany({ where: { isSystem: false }, select: { key: true, name: true, channel: true }, orderBy: { key: "asc" } }),
    prisma.billingPlan.findMany({ select: { code: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  const keys = [...new Map(templates.map((t) => [t.key, { key: t.key, name: t.name, channels: templates.filter((x) => x.key === t.key).map((x) => x.channel) }])).values()];
  return (
    <div className="space-y-6">
      <PageHeader title="Broadcasts" />
      <p className="text-sm text-muted-foreground">
        Send one message to many workspaces by e-mail, WhatsApp, the in-app inbox or push. The words come from a{" "}
        <Link href="/templates" className="underline underline-offset-4">message template</Link>; sending is throttled, and WhatsApp and push wait for the morning during quiet hours (21:00 to 07:00, Lagos time).
      </p>
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <caption className="sr-only">Broadcasts, newest first</caption>
          <thead className="bg-muted/50 text-left">
            <tr>
              <th scope="col" className="px-3 py-2 font-medium">Broadcast</th>
              <th scope="col" className="px-3 py-2 font-medium">Status</th>
              <th scope="col" className="px-3 py-2 font-medium">Channels</th>
              <th scope="col" className="px-3 py-2 font-medium">Starts</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">People</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Sent</th>
              <th scope="col" className="px-3 py-2 text-right font-medium">Failed</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">No broadcasts yet.</td>
              </tr>
            ) : (
              campaigns.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-3 py-2">
                    <Link href={`/broadcasts/${c.id}`} className="font-medium underline-offset-4 hover:underline">{c.name}</Link>
                    <div className="text-xs text-muted-foreground">{describeAudience(c.audience)} · <span className="font-mono">{c.templateKey}</span></div>
                  </td>
                  <td className="px-3 py-2"><Badge variant={c.status === "FAILED" || c.status === "PARTIAL" ? "destructive" : c.status === "SENT" ? "default" : "secondary"}>{CAMPAIGN_STATUS_LABELS[c.status] ?? c.status}</Badge></td>
                  <td className="px-3 py-2">{c.channels.map((ch) => BROADCAST_CHANNEL_LABELS[ch as BroadcastChannel]).join(", ")}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{c.status === "DRAFT" ? "Draft" : when(c.startedAt ?? c.scheduledAt)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.recipientCount}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.stats.sent}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.stats.failed}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {canWrite && <NewBroadcastForm templates={keys} plans={plans} />}
    </div>
  );
}
