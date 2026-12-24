import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { sendEmail } from "@/lib/email/send";
import { notificationEmail } from "@/lib/email/templates";
import { urls } from "@/lib/hosts";
import { parseTenantSettings } from "@/lib/tenant/settings";
import type { Prisma } from "@/lib/generated/prisma/client";
import { BASE_LOCALE, parseVariables, renderTemplate, sampleData, type RenderedMessage, type TemplateVariable } from "@/lib/shared/message-template";
import {
  BROADCAST_CHANNELS,
  BROADCAST_CHANNEL_LABELS,
  BroadcastAudienceSchema,
  RECIPIENT_VARIABLES,
  TEMPLATE_CHANNEL_FOR,
  missingCampaignValues,
  parseBroadcastAudience,
  segmentPermissions,
  tallyStats,
  tenantMatches,
  type BroadcastAudience,
  type BroadcastChannel,
  type BroadcastMessageStatus,
} from "@/lib/shared/broadcast";
import { toWhatsAppNumber, whatsappAdapter } from "./whatsapp";
import { smsAdapter } from "./sms";

/**
 * CON-006: console broadcasts. A campaign is a template key (CON-007), the
 * channels to use, an audience and fixed values; scheduling freezes it, and
 * the comms-broadcasts job (`broadcast-sender.ts`) writes one message per
 * recipient and channel and sends them, throttled. All functions run in
 * platform context.
 */

export const CampaignInput = z.object({
  name: z.string().trim().min(3).max(120),
  templateKey: z.string().trim().min(3).max(80),
  channels: z.array(z.enum(BROADCAST_CHANNELS)).min(1).max(BROADCAST_CHANNELS.length).transform((c) => [...new Set(c)]),
  audience: BroadcastAudienceSchema.default({}),
  data: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/), z.string().max(500)).default({}),
  ratePerMinute: z.number().int().min(1).max(600).default(60),
  respectQuietHours: z.boolean().default(true),
});
export type CampaignInput = z.infer<typeof CampaignInput>;

export const ScheduleInput = z.object({
  /** Omit (or a past time) to start on the next run of the sender, within a minute. */
  scheduledAt: z.coerce.date().optional().nullable(),
});

export const TestSendInput = z.object({
  email: z.email().max(200).optional().nullable(),
  phone: z.string().trim().max(30).optional().nullable(),
});

const EDITABLE = new Set(["DRAFT"]);

/* ---------------- templates ---------------- */

export type LoadedTemplate = { variables: TemplateVariable[]; versions: Map<string, { subject: string | null; title: string | null; body: string }> };

/** The live versions per channel for a key (push reads the in-app template). Missing channel = nothing published. */
export async function loadCampaignTemplates(key: string, channels: BroadcastChannel[]): Promise<Map<BroadcastChannel, LoadedTemplate>> {
  const templateChannels = [...new Set(channels.map((c) => TEMPLATE_CHANNEL_FOR[c]))];
  const rows = await prisma.commsTemplate.findMany({
    where: { key, channel: { in: templateChannels } },
    include: { versions: { where: { status: "PUBLISHED" }, select: { locale: true, subject: true, title: true, body: true } } },
  });
  const out = new Map<BroadcastChannel, LoadedTemplate>();
  for (const c of channels) {
    const t = rows.find((r) => r.channel === TEMPLATE_CHANNEL_FOR[c]);
    if (!t || !t.versions.some((v) => v.locale === BASE_LOCALE)) continue;
    out.set(c, { variables: parseVariables(t.variables), versions: new Map(t.versions.map((v) => [v.locale, { subject: v.subject, title: v.title, body: v.body }])) });
  }
  return out;
}

/** Fill a loaded template in the recipient's language (English fallback). Throws TemplateRenderError on a missing required value. */
export function renderFor(t: LoadedTemplate, channel: BroadcastChannel, locale: string, data: Record<string, string>): RenderedMessage {
  const v = t.versions.get(locale) ?? t.versions.get(BASE_LOCALE)!;
  return renderTemplate(TEMPLATE_CHANNEL_FOR[channel], t.variables, v, data);
}

/** Problems that stop a campaign from being scheduled, in plain words. Empty = ready. */
export async function campaignProblems(c: { templateKey: string; channels: BroadcastChannel[]; data: unknown }): Promise<string[]> {
  const problems: string[] = [];
  const templates = await loadCampaignTemplates(c.templateKey, c.channels);
  const data = campaignData(c.data);
  for (const ch of c.channels) {
    const t = templates.get(ch);
    if (!t) {
      problems.push(`${BROADCAST_CHANNEL_LABELS[ch]}: publish an English version of the ${TEMPLATE_CHANNEL_FOR[ch] === "IN_APP" ? "in-app" : BROADCAST_CHANNEL_LABELS[ch]} template "${c.templateKey}" first.`);
      continue;
    }
    const missing = missingCampaignValues(t.variables, data);
    if (missing.length) problems.push(`${BROADCAST_CHANNEL_LABELS[ch]}: give a value for ${missing.map((m) => `{{${m}}}`).join(", ")}.`);
  }
  return [...new Set(problems)];
}

export const campaignData = (raw: unknown): Record<string, string> =>
  raw && typeof raw === "object" && !Array.isArray(raw) ? Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};

/* ---------------- audience ---------------- */

export type Recipient = {
  id: string;
  tenantId: string;
  email: string;
  phone: string | null;
  firstName: string | null;
  lastName: string | null;
  expoPushTokens: string[];
  notificationPrefs: unknown;
};
export type RecipientTenant = { id: string; name: string; slug: string; locale: string; modules: string[] };

/** Workspaces (not archived) and their active users that the audience reaches. */
export async function resolveBroadcastAudience(audience: BroadcastAudience): Promise<{ tenants: RecipientTenant[]; users: Recipient[] }> {
  if (audience.tenantIds && audience.tenantIds.length === 0) return { tenants: [], users: [] };
  const tenants = await prisma.tenant.findMany({
    where: { status: { not: "ARCHIVED" }, archivedAt: null, ...(audience.tenantIds ? { id: { in: audience.tenantIds } } : {}) },
    select: { id: true, name: true, slug: true, region: true, settingsJson: true, activeModules: true },
  });
  if (!tenants.length) return { tenants: [], users: [] };
  const subs = await prisma.billingSubscription.findMany({
    where: { tenantId: { in: tenants.map((t) => t.id) } },
    select: { tenantId: true, status: true, planVersion: { select: { plan: { select: { code: true } } } } },
  });
  const subBy = new Map(subs.map((s) => [s.tenantId, s]));
  const matched = tenants.filter((t) =>
    tenantMatches(audience, {
      tenantId: t.id,
      modules: t.activeModules,
      planCode: subBy.get(t.id)?.planVersion.plan.code ?? null,
      subscriptionStatus: subBy.get(t.id)?.status ?? null,
      region: t.region,
    }),
  );
  if (!matched.length) return { tenants: [], users: [] };
  const users = await prisma.tenantUser.findMany({
    where: { tenantId: { in: matched.map((t) => t.id) }, status: "ACTIVE", ...(audience.ownersOnly ? { isOwner: true } : segmentWhere(audience)) },
    select: { id: true, tenantId: true, email: true, phone: true, firstName: true, lastName: true, expoPushTokens: true, notificationPrefs: true },
    orderBy: [{ tenantId: "asc" }, { createdAt: "asc" }],
  });
  return {
    tenants: matched.map((t) => ({ id: t.id, name: t.name, slug: t.slug, locale: parseTenantSettings(t.settingsJson).locale, modules: t.activeModules })),
    users,
  };
}

/** CON-006: role segments: owners, plus anyone holding one of the segment permissions (station or fleet). */
function segmentWhere(audience: BroadcastAudience): Prisma.TenantUserWhereInput {
  const keys = segmentPermissions(audience.roleSegments);
  if (!keys.length) return {};
  return { OR: [{ isOwner: true }, { stationPermissions: { hasSome: keys } }, { fleetPermissions: { hasSome: keys } }] };
}

/** Values for one recipient: the campaign's fixed values plus who they are. */
export function recipientData(fixed: Record<string, string>, user: Pick<Recipient, "firstName" | "lastName" | "email">, tenant: Pick<RecipientTenant, "name" | "slug">): Record<string, string> {
  const fullName = [user.firstName, user.lastName].filter(Boolean).join(" ");
  return { ...fixed, firstName: user.firstName || "there", fullName: fullName || user.email, tenantName: tenant.name, workspaceUrl: urls.tenant(tenant.slug, "/") };
}

/* ---------------- console reads ---------------- */

async function inAppReadCount(campaignId: string): Promise<number> {
  // The inbox items were created for this campaign only, so every read delivery on them is one of ours.
  const rows = await prisma.commsMessage.findMany({ where: { campaignId, channel: "IN_APP", inboxMessageId: { not: null } }, distinct: ["inboxMessageId"], select: { inboxMessageId: true } });
  const ids = rows.map((r) => r.inboxMessageId!).filter(Boolean);
  let read = 0;
  for (let i = 0; i < ids.length; i += 1000) {
    read += await prisma.notificationDelivery.count({ where: { messageId: { in: ids.slice(i, i + 1000) }, channel: "IN_APP", readAt: { not: null } } });
  }
  return read;
}

export async function campaignStats(campaignId: string) {
  const [groups, inAppRead] = await Promise.all([
    prisma.commsMessage.groupBy({ by: ["channel", "status"], where: { campaignId }, _count: { _all: true } }),
    inAppReadCount(campaignId),
  ]);
  return tallyStats(groups.map((g) => ({ channel: g.channel as BroadcastChannel, status: g.status as BroadcastMessageStatus, count: g._count._all })), inAppRead);
}

const listSelect = {
  id: true,
  name: true,
  templateKey: true,
  channels: true,
  audience: true,
  status: true,
  scheduledAt: true,
  startedAt: true,
  finishedAt: true,
  recipientCount: true,
  createdAt: true,
  createdBy: { select: { email: true } },
} as const;

/** Campaigns, newest first, with sent / failed totals per campaign (one grouped query). */
export async function listCampaigns() {
  const rows = await prisma.commsCampaign.findMany({ orderBy: { createdAt: "desc" }, take: 200, select: listSelect });
  const groups = rows.length
    ? await prisma.commsMessage.groupBy({ by: ["campaignId", "channel", "status"], where: { campaignId: { in: rows.map((r) => r.id) } }, _count: { _all: true } })
    : [];
  return rows.map(({ createdBy, ...c }) => {
    const mine = groups.filter((g) => g.campaignId === c.id).map((g) => ({ channel: g.channel as BroadcastChannel, status: g.status as BroadcastMessageStatus, count: g._count._all }));
    return { ...c, audience: parseBroadcastAudience(c.audience), createdBy: createdBy.email, stats: tallyStats(mine).total };
  });
}

export async function getCampaign(id: string) {
  const c = await prisma.commsCampaign.findUnique({ where: { id }, include: { createdBy: { select: { email: true } } } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  const [stats, failures, problems] = await Promise.all([
    campaignStats(id),
    prisma.commsMessage.findMany({
      where: { campaignId: id, status: { in: ["FAILED", "SKIPPED"] } },
      orderBy: { updatedAt: "desc" },
      take: 50,
      select: { id: true, tenantId: true, userId: true, channel: true, status: true, error: true, attempts: true, updatedAt: true },
    }),
    c.status === "DRAFT" ? campaignProblems({ templateKey: c.templateKey, channels: c.channels as BroadcastChannel[], data: c.data }) : Promise.resolve([]),
  ]);
  // Reasons grouped, so the console shows "312 × No phone number" rather than 312 rows.
  const reasons = await prisma.commsMessage.groupBy({ by: ["channel", "status", "error"], where: { campaignId: id, status: { in: ["FAILED", "SKIPPED"] } }, _count: { _all: true } });
  return {
    campaign: { ...c, audience: parseBroadcastAudience(c.audience), data: campaignData(c.data), createdBy: c.createdBy.email },
    stats,
    problems,
    reasons: reasons.map((r) => ({ channel: r.channel, status: r.status, error: r.error ?? "", count: r._count._all })).sort((a, b) => b.count - a.count),
    recentFailures: failures,
  };
}

/* ---------------- console writes ---------------- */

export async function createCampaign(input: CampaignInput, actorId: string) {
  return prisma.commsCampaign.create({
    data: {
      name: input.name,
      templateKey: input.templateKey,
      channels: input.channels,
      audience: input.audience as Prisma.InputJsonValue,
      data: input.data as Prisma.InputJsonValue,
      ratePerMinute: input.ratePerMinute,
      respectQuietHours: input.respectQuietHours,
      createdById: actorId,
    },
  });
}

export async function updateCampaign(id: string, input: CampaignInput) {
  const r = await prisma.commsCampaign.updateMany({
    where: { id, status: "DRAFT" },
    data: {
      name: input.name,
      templateKey: input.templateKey,
      channels: input.channels,
      audience: input.audience as Prisma.InputJsonValue,
      data: input.data as Prisma.InputJsonValue,
      ratePerMinute: input.ratePerMinute,
      respectQuietHours: input.respectQuietHours,
    },
  });
  if (!r.count) await refuseUnlessDraft(id);
  return prisma.commsCampaign.findUniqueOrThrow({ where: { id } });
}

async function refuseUnlessDraft(id: string): Promise<never> {
  const c = await prisma.commsCampaign.findUnique({ where: { id }, select: { status: true } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  if (!EDITABLE.has(c.status)) throw new DomainError(409, "broadcast_not_draft", "Only a draft can be changed. Cancel it and make a copy instead.");
  throw new DomainError(409, "broadcast_not_draft", "Only a draft can be changed.");
}

/**
 * Dry run: who it would reach per channel (with the reasons some would be
 * skipped) and the words with sample values. Saves nothing.
 */
export async function previewCampaign(id: string) {
  const c = await prisma.commsCampaign.findUnique({ where: { id } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  const channels = c.channels as BroadcastChannel[];
  const { tenants, users } = await resolveBroadcastAudience(parseBroadcastAudience(c.audience));
  const reach = Object.fromEntries(
    channels.map((ch) => {
      const able =
        ch === "EMAIL" ? users.filter((u) => !!u.email).length : ch === "WHATSAPP" || ch === "SMS" ? users.filter((u) => toWhatsAppNumber(u.phone)).length : ch === "PUSH" ? users.filter((u) => u.expoPushTokens.length > 0).length : users.length;
      return [ch, { recipients: users.length, reachable: able }];
    }),
  );
  const templates = await loadCampaignTemplates(c.templateKey, channels);
  const sample = { ...sampleData(RECIPIENT_VARIABLES), ...campaignData(c.data) };
  const rendered = Object.fromEntries(
    channels.map((ch) => {
      const t = templates.get(ch);
      if (!t) return [ch, null];
      const v = t.versions.get(BASE_LOCALE)!;
      return [ch, renderTemplate(TEMPLATE_CHANNEL_FOR[ch], t.variables, v, { ...sampleData(t.variables), ...sample }, { lenient: true })];
    }),
  );
  return {
    tenants: tenants.length,
    users: users.length,
    reach,
    rendered,
    problems: await campaignProblems({ templateKey: c.templateKey, channels, data: c.data }),
    whatsappConfigured: !!whatsappAdapter(),
    smsConfigured: !!smsAdapter(),
  };
}

/** Send the English words once to a staff address (e-mail) and/or phone (WhatsApp). Nothing is recorded as a campaign message. */
export async function testSendCampaign(id: string, to: z.infer<typeof TestSendInput>, actor: { email: string; firstName?: string | null; lastName?: string | null }) {
  const c = await prisma.commsCampaign.findUnique({ where: { id } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  const channels = c.channels as BroadcastChannel[];
  const templates = await loadCampaignTemplates(c.templateKey, channels);
  const data = { ...recipientData(campaignData(c.data), { firstName: actor.firstName ?? null, lastName: actor.lastName ?? null, email: actor.email }, { name: "Test workspace", slug: "test" }) };
  const results: { channel: BroadcastChannel; ok: boolean; detail: string }[] = [];
  if (channels.includes("EMAIL")) {
    const t = templates.get("EMAIL");
    const target = to.email || actor.email;
    if (!t) results.push({ channel: "EMAIL", ok: false, detail: "No published e-mail template." });
    else {
      const m = renderTemplate("EMAIL", t.variables, t.versions.get(BASE_LOCALE)!, { ...sampleData(t.variables), ...data }, { lenient: true });
      await sendEmail({ to: target, subject: `[Test] ${m.subject ?? c.name}`, html: notificationEmail({ name: data.firstName, title: m.title ?? c.name, body: m.body, moduleLabel: "OpsTrack" }), text: m.body });
      results.push({ channel: "EMAIL", ok: true, detail: `Sent to ${target}.` });
    }
  }
  if (channels.includes("WHATSAPP") && to.phone) {
    const t = templates.get("WHATSAPP");
    const adapter = whatsappAdapter();
    const number = toWhatsAppNumber(to.phone);
    if (!t) results.push({ channel: "WHATSAPP", ok: false, detail: "No published WhatsApp template." });
    else if (!adapter) results.push({ channel: "WHATSAPP", ok: false, detail: "WhatsApp provider is not configured." });
    else if (!number) results.push({ channel: "WHATSAPP", ok: false, detail: "That is not a phone number." });
    else {
      const m = renderTemplate("WHATSAPP", t.variables, t.versions.get(BASE_LOCALE)!, { ...sampleData(t.variables), ...data }, { lenient: true });
      try {
        await adapter.sendText(number, `[Test] ${m.body}`);
        results.push({ channel: "WHATSAPP", ok: true, detail: `Sent to ${number.slice(0, 3)}…${number.slice(-3)}.` });
      } catch (err) {
        results.push({ channel: "WHATSAPP", ok: false, detail: err instanceof Error ? err.message : "Send failed." });
      }
    }
  }
  // NOT-004 follow-up: SMS test.
  if (channels.includes("SMS") && to.phone) {
    const t = templates.get("SMS");
    const adapter = smsAdapter();
    const number = toWhatsAppNumber(to.phone);
    if (!t) results.push({ channel: "SMS", ok: false, detail: "No published SMS template." });
    else if (!adapter) results.push({ channel: "SMS", ok: false, detail: "SMS provider is not configured." });
    else if (!number) results.push({ channel: "SMS", ok: false, detail: "That is not a phone number." });
    else {
      const m = renderTemplate("SMS", t.variables, t.versions.get(BASE_LOCALE)!, { ...sampleData(t.variables), ...data }, { lenient: true });
      try {
        await adapter.sendText(number, `[Test] ${m.body}`);
        results.push({ channel: "SMS", ok: true, detail: `Sent to ${number.slice(0, 3)}…${number.slice(-3)}.` });
      } catch (err) {
        results.push({ channel: "SMS", ok: false, detail: err instanceof Error ? err.message : "Send failed." });
      }
    }
  }
  if (!results.length) throw new DomainError(400, "validation_error", "Test sends go by e-mail, WhatsApp or SMS; give a phone number for WhatsApp or SMS.");
  return { results };
}

/** Freeze the draft and start it at `scheduledAt` (or now). Refused while it has problems. */
export async function scheduleCampaign(id: string, scheduledAt: Date | null | undefined) {
  const c = await prisma.commsCampaign.findUnique({ where: { id } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  if (c.status !== "DRAFT") throw new DomainError(409, "broadcast_not_draft", "This broadcast has already been scheduled or sent.");
  const problems = await campaignProblems({ templateKey: c.templateKey, channels: c.channels as BroadcastChannel[], data: c.data });
  if (problems.length) throw new DomainError(400, "broadcast_not_ready", `Fix the broadcast first: ${problems.join(" ")}`);
  const audience = parseBroadcastAudience(c.audience);
  if (audience.tenantIds && audience.tenantIds.length === 0) throw new DomainError(400, "broadcast_not_ready", "The audience reaches no one.");
  const when = scheduledAt && scheduledAt.getTime() > Date.now() ? scheduledAt : new Date();
  const r = await prisma.commsCampaign.updateMany({ where: { id, status: "DRAFT" }, data: { status: "SCHEDULED", scheduledAt: when } });
  if (!r.count) throw new DomainError(409, "broadcast_not_draft", "This broadcast has already been scheduled or sent.");
  return prisma.commsCampaign.findUniqueOrThrow({ where: { id } });
}

/** Stop a scheduled or sending broadcast. Messages already sent stay sent; the rest are marked cancelled. */
export async function cancelCampaign(id: string) {
  return prisma.$transaction(async (tx) => {
    const r = await tx.commsCampaign.updateMany({ where: { id, status: { in: ["DRAFT", "SCHEDULED", "SENDING"] } }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    if (!r.count) {
      const c = await tx.commsCampaign.findUnique({ where: { id }, select: { id: true } });
      if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
      throw new DomainError(409, "broadcast_finished", "This broadcast has finished; there is nothing left to cancel.");
    }
    const left = await tx.commsMessage.updateMany({ where: { campaignId: id, status: "PENDING" }, data: { status: "CANCELLED", error: "Broadcast cancelled." } });
    return { cancelled: left.count };
  });
}

/** Copy any campaign into a new draft (to resend, or to fix a cancelled one). */
export async function duplicateCampaign(id: string, actorId: string) {
  const c = await prisma.commsCampaign.findUnique({ where: { id } });
  if (!c) throw new DomainError(404, "not_found", "Broadcast not found.");
  return prisma.commsCampaign.create({
    data: {
      name: `${c.name} (copy)`.slice(0, 120),
      templateKey: c.templateKey,
      channels: c.channels,
      audience: c.audience as Prisma.InputJsonValue,
      data: c.data as Prisma.InputJsonValue,
      ratePerMinute: c.ratePerMinute,
      respectQuietHours: c.respectQuietHours,
      createdById: actorId,
    },
  });
}
