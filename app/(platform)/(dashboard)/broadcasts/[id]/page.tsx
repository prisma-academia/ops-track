import { notFound } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { DomainError } from "@/lib/api/domain-error";
import { getCampaign } from "@/lib/comms/broadcasts";
import { BROADCAST_CHANNEL_LABELS, CAMPAIGN_STATUS_LABELS, describeAudience, type BroadcastChannel, type ChannelStats } from "@/lib/shared/broadcast";
import { BroadcastActions } from "./broadcast-actions";
import { LiveRefresh, MessageLog } from "./message-log";

const when = (d: Date | null) => (d ? d.toLocaleString("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const COLUMNS: { key: keyof ChannelStats; label: string }[] = [
  { key: "total", label: "Messages" },
  { key: "waiting", label: "Waiting" },
  { key: "sent", label: "Sent" },
  { key: "delivered", label: "Delivered" },
  { key: "read", label: "Read" },
  { key: "failed", label: "Failed" },
  { key: "skipped", label: "Skipped" },
  { key: "cancelled", label: "Cancelled" },
];

/** CON-006: one broadcast: delivery numbers per channel, why messages failed or were skipped, and the actions for its state. */
export default async function BroadcastPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_READ.key);
  const { id } = await params;
  const detail = await getCampaign(id).catch((e) => {
    if (e instanceof DomainError && e.status === 404) notFound();
    throw e;
  });
  const { campaign: c, stats, problems, reasons } = detail;
  const canWrite = hasPermission(actor, PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  const [templates, plans, me] = await Promise.all([
    prisma.commsTemplate.findMany({ where: { key: c.templateKey }, select: { channel: true } }),
    prisma.billingPlan.findMany({ select: { code: true, name: true }, orderBy: { name: "asc" } }),
    prisma.platformUser.findUnique({ where: { id: actor.userId }, select: { email: true } }),
  ]);
  const channels = c.channels as BroadcastChannel[];
  return (
    <div className="space-y-6">
      <PageHeader title={c.name} backHref="/broadcasts" />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge variant={c.status === "FAILED" || c.status === "PARTIAL" ? "destructive" : c.status === "SENT" ? "default" : "secondary"}>{CAMPAIGN_STATUS_LABELS[c.status] ?? c.status}</Badge>
        <span className="text-muted-foreground">
          Template <span className="font-mono">{c.templateKey}</span> · {describeAudience(c.audience)} · {c.ratePerMinute} per minute{c.respectQuietHours ? " · quiet hours on" : ""} · by {c.createdBy}
        </span>
      </div>
      <LiveRefresh active={c.status === "SENDING" || c.status === "SCHEDULED"} />
      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        <div><dt className="text-muted-foreground">Scheduled for</dt><dd>{when(c.scheduledAt)}</dd></div>
        <div><dt className="text-muted-foreground">Started</dt><dd>{when(c.startedAt)}</dd></div>
        <div><dt className="text-muted-foreground">Finished</dt><dd>{when(c.finishedAt ?? c.cancelledAt)}</dd></div>
        <div><dt className="text-muted-foreground">People reached</dt><dd className="tabular-nums">{c.recipientCount}</dd></div>
      </dl>

      {c.status !== "DRAFT" && (
        <section aria-labelledby="bc-stats" className="space-y-2">
          <h2 id="bc-stats" className="text-base font-semibold">Delivery</h2>
          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <caption className="sr-only">Messages per channel. Sent includes delivered and read; delivered includes read.</caption>
              <thead className="bg-muted/50 text-left">
                <tr>
                  <th scope="col" className="px-3 py-2 font-medium">Channel</th>
                  {COLUMNS.map((col) => <th key={col.key} scope="col" className="px-3 py-2 text-right font-medium">{col.label}</th>)}
                </tr>
              </thead>
              <tbody>
                {channels.map((ch) => (
                  <tr key={ch} className="border-t">
                    <th scope="row" className="px-3 py-2 text-left font-medium">{BROADCAST_CHANNEL_LABELS[ch]}</th>
                    {COLUMNS.map((col) => <td key={col.key} className="px-3 py-2 text-right tabular-nums">{ch === "EMAIL" && (col.key === "delivered" || col.key === "read") ? <span className="text-muted-foreground" title="E-mail has no delivery receipts yet">n/a</span> : stats.byChannel[ch][col.key]}</td>)}
                  </tr>
                ))}
                <tr className="border-t bg-muted/30 font-medium">
                  <th scope="row" className="px-3 py-2 text-left">All channels</th>
                  {COLUMNS.map((col) => <td key={col.key} className="px-3 py-2 text-right tabular-nums">{stats.total[col.key]}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted-foreground">Sent includes delivered and read. WhatsApp delivered and read come from provider receipts; in-app read is when the person opened it in their inbox; push and e-mail have no receipts.</p>
        </section>
      )}

      {reasons.length > 0 && (
        <section aria-labelledby="bc-reasons" className="space-y-2">
          <h2 id="bc-reasons" className="text-base font-semibold">Not delivered, and why</h2>
          <ul className="divide-y rounded-lg border text-sm">
            {reasons.map((r) => (
              <li key={`${r.channel}-${r.status}-${r.error}`} className="flex justify-between gap-3 px-3 py-2">
                <span>{BROADCAST_CHANNEL_LABELS[r.channel as BroadcastChannel]} · {r.status === "FAILED" ? "Failed" : "Skipped"}: {r.error || "No reason recorded."}</span>
                <span className="tabular-nums">{r.count}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {c.status !== "DRAFT" && <MessageLog campaignId={c.id} channels={channels} />}

      <BroadcastActions
        campaign={{ id: c.id, name: c.name, templateKey: c.templateKey, status: c.status, channels: c.channels, audience: c.audience, data: c.data, ratePerMinute: c.ratePerMinute, respectQuietHours: c.respectQuietHours }}
        problems={problems}
        templateChannels={templates.map((t) => t.channel)}
        plans={plans}
        myEmail={me?.email ?? ""}
        canWrite={canWrite}
      />
    </div>
  );
}
