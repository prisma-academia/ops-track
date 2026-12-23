import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import type { Prisma } from "@/lib/generated/prisma/client";
import {
  BASE_LOCALE,
  TEMPLATE_CHANNELS,
  TEMPLATE_LOCALES,
  TemplateVariableSchema,
  hasErrors,
  lintTemplate,
  parseVariables,
  renderTemplate,
  type RenderedMessage,
  type TemplateChannel,
  type TemplateLocale,
} from "@/lib/shared/message-template";
import { SYSTEM_TEMPLATES } from "./catalogue";

/**
 * CON-007: versioned message templates. A template (key + channel) declares
 * its variables; its words live in versions per locale. Per template and
 * locale there is at most one PUBLISHED version (what is sent), any number of
 * RETIRED ones (history, for rollback) and at most one DRAFT (being edited).
 */

export const LocaleSchema = z.enum(TEMPLATE_LOCALES);
export const ChannelSchema = z.enum(TEMPLATE_CHANNELS);

export const NewTemplateInput = z.object({
  key: z.string().trim().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/, "Use lower case words separated by dots, e.g. broadcast.price_change.").max(80),
  channel: ChannelSchema,
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().max(300).optional().nullable(),
  variables: z.array(TemplateVariableSchema).max(30).default([]),
});

export const TemplateUpdateInput = z.object({
  name: z.string().trim().min(3).max(120).optional(),
  description: z.string().trim().max(300).optional().nullable(),
  variables: z.array(TemplateVariableSchema).max(30).optional(),
});

export const DraftInput = z.object({
  locale: LocaleSchema,
  subject: z.string().max(400).optional().nullable(),
  title: z.string().max(400).optional().nullable(),
  body: z.string().min(1).max(6000),
  note: z.string().trim().max(200).optional().nullable(),
});

/** Built-in templates exist in every database, each with an English v1 draft of the current text. Idempotent. */
export async function ensureSystemTemplates(): Promise<void> {
  const existing = await prisma.commsTemplate.findMany({ where: { isSystem: true }, select: { id: true, key: true, channel: true, variables: true, name: true, description: true } });
  const byKey = new Map(existing.map((t) => [`${t.key}|${t.channel}`, t]));
  const missing = SYSTEM_TEMPLATES.filter((s) => !byKey.has(`${s.key}|${s.channel}`));
  if (missing.length) {
    await prisma.commsTemplate.createMany({
      data: missing.map((s) => ({ key: s.key, channel: s.channel, name: s.name, description: s.description, variables: s.variables as Prisma.InputJsonValue, isSystem: true })),
      skipDuplicates: true,
    });
    const created = await prisma.commsTemplate.findMany({ where: { isSystem: true, OR: missing.map((s) => ({ key: s.key, channel: s.channel })) }, select: { id: true, key: true, channel: true } });
    await prisma.commsTemplateVersion.createMany({
      data: created.map((t) => {
        const s = missing.find((m) => m.key === t.key && m.channel === t.channel)!;
        return { templateId: t.id, locale: BASE_LOCALE, version: 1, subject: s.starter.subject ?? null, title: s.starter.title ?? null, body: s.starter.body, note: "Built-in text" };
      }),
      skipDuplicates: true,
    });
  }
  // The code decides what values a built-in template gets: keep the declaration in step with it.
  for (const s of SYSTEM_TEMPLATES) {
    const t = byKey.get(`${s.key}|${s.channel}`);
    if (t && JSON.stringify(t.variables) !== JSON.stringify(s.variables)) {
      await prisma.commsTemplate.update({ where: { id: t.id }, data: { variables: s.variables as Prisma.InputJsonValue } });
    }
  }
}

export async function listTemplates() {
  const rows = await prisma.commsTemplate.findMany({
    orderBy: [{ isSystem: "desc" }, { key: "asc" }, { channel: "asc" }],
    include: { versions: { select: { locale: true, version: true, status: true, publishedAt: true }, orderBy: { version: "desc" } } },
  });
  return rows.map(({ versions, ...t }) => ({
    ...t,
    variables: parseVariables(t.variables),
    live: Object.fromEntries(versions.filter((v) => v.status === "PUBLISHED").map((v) => [v.locale, v.version])) as Partial<Record<TemplateLocale, number>>,
    drafts: [...new Set(versions.filter((v) => v.status === "DRAFT").map((v) => v.locale))],
  }));
}

export async function getTemplate(id: string) {
  const t = await prisma.commsTemplate.findUnique({ where: { id }, include: { versions: { orderBy: [{ locale: "asc" }, { version: "desc" }] } } });
  if (!t) throw new DomainError(404, "not_found", "Template not found.");
  return { ...t, variables: parseVariables(t.variables) };
}

export async function createTemplate(input: z.infer<typeof NewTemplateInput>, actorId: string) {
  const exists = await prisma.commsTemplate.findUnique({ where: { key_channel: { key: input.key, channel: input.channel } }, select: { id: true } });
  if (exists) throw new DomainError(409, "template_exists", "A template with this key and channel already exists.");
  assertUniqueNames(input.variables);
  return prisma.commsTemplate.create({ data: { key: input.key, channel: input.channel, name: input.name, description: input.description ?? null, variables: input.variables as Prisma.InputJsonValue, createdById: actorId } });
}

export async function updateTemplate(id: string, input: z.infer<typeof TemplateUpdateInput>) {
  const t = await prisma.commsTemplate.findUnique({ where: { id }, select: { isSystem: true } });
  if (!t) throw new DomainError(404, "not_found", "Template not found.");
  if (input.variables) {
    if (t.isSystem) throw new DomainError(400, "template_system_locked", "Built-in templates get their variables from the code that sends them.");
    assertUniqueNames(input.variables);
  }
  return prisma.commsTemplate.update({
    where: { id },
    data: { name: input.name, description: input.description === undefined ? undefined : input.description, variables: input.variables ? (input.variables as Prisma.InputJsonValue) : undefined },
  });
}

function assertUniqueNames(vars: { name: string }[]) {
  const names = vars.map((v) => v.name);
  if (new Set(names).size !== names.length) throw new DomainError(400, "validation_error", "Each variable name can only be declared once.");
}

/** Save the words for a locale. Edits the open draft, or starts one numbered after the latest version. */
export async function saveDraft(templateId: string, input: z.infer<typeof DraftInput>, actorId: string) {
  const t = await prisma.commsTemplate.findUnique({ where: { id: templateId }, select: { id: true } });
  if (!t) throw new DomainError(404, "not_found", "Template not found.");
  const content = { subject: input.subject || null, title: input.title || null, body: input.body, note: input.note || null };
  const draft = await prisma.commsTemplateVersion.findFirst({ where: { templateId, locale: input.locale, status: "DRAFT" }, select: { id: true } });
  if (draft) return prisma.commsTemplateVersion.update({ where: { id: draft.id }, data: { ...content, createdById: actorId } });
  const last = await prisma.commsTemplateVersion.findFirst({ where: { templateId, locale: input.locale }, orderBy: { version: "desc" }, select: { version: true } });
  return prisma.commsTemplateVersion.create({ data: { templateId, locale: input.locale, version: (last?.version ?? 0) + 1, ...content, createdById: actorId } });
}

/** Lint a stored version against its template (what publishing checks). */
export async function lintVersion(versionId: string) {
  const v = await prisma.commsTemplateVersion.findUnique({ where: { id: versionId }, include: { template: true } });
  if (!v) throw new DomainError(404, "not_found", "Template version not found.");
  return { version: v, issues: lintTemplate(v.template.channel, parseVariables(v.template.variables), v) };
}

/**
 * Make a version the live one for its locale. A draft or a retired version can
 * be published (the latter is a rollback to a chosen version). Refused while
 * the lint reports an error, and for other locales until English is live.
 */
export async function publishVersion(versionId: string, actorId: string) {
  const { version: v, issues } = await lintVersion(versionId);
  if (v.status === "PUBLISHED") throw new DomainError(409, "template_already_published", "This version is already live.");
  if (hasErrors(issues)) throw new DomainError(400, "template_lint_failed", `Fix the template first: ${issues.filter((i) => i.level === "error").map((i) => i.message).join(" ")}`);
  if (v.locale !== BASE_LOCALE) {
    const base = await prisma.commsTemplateVersion.count({ where: { templateId: v.templateId, locale: BASE_LOCALE, status: "PUBLISHED" } });
    if (!base) throw new DomainError(400, "template_base_locale_required", "Publish the English version first; other languages fall back to it.");
  }
  return swapLive(v.templateId, v.locale, v.id, actorId);
}

/** Go back to the version that was live before the current one (repeat to go further back). */
export async function rollbackLocale(templateId: string, locale: TemplateLocale, actorId: string) {
  const current = await prisma.commsTemplateVersion.findFirst({ where: { templateId, locale, status: "PUBLISHED" }, orderBy: { publishedAt: "desc" } });
  if (!current) throw new DomainError(409, "template_nothing_to_roll_back", "Nothing is live in this language.");
  const previous = await prisma.commsTemplateVersion.findFirst({
    where: { templateId, locale, status: "RETIRED", publishedAt: { not: null }, version: { lt: current.version } },
    orderBy: { version: "desc" },
  });
  if (!previous) throw new DomainError(409, "template_nothing_to_roll_back", "There is no earlier published version to go back to.");
  return swapLive(templateId, locale, previous.id, actorId);
}

/** Stop using the template in a locale: messages go back to the built-in text (or English). */
export async function unpublishLocale(templateId: string, locale: TemplateLocale) {
  return prisma.$transaction(async (tx) => {
    await tx.commsTemplate.update({ where: { id: templateId }, data: { updatedAt: new Date() } }); // row lock: one change at a time
    if (locale === BASE_LOCALE) {
      const others = await tx.commsTemplateVersion.count({ where: { templateId, locale: { not: BASE_LOCALE }, status: "PUBLISHED" } });
      if (others) throw new DomainError(400, "template_base_locale_required", "Unpublish the other languages first; they rely on English.");
    }
    const r = await tx.commsTemplateVersion.updateMany({ where: { templateId, locale, status: "PUBLISHED" }, data: { status: "RETIRED" } });
    if (!r.count) throw new DomainError(409, "template_nothing_to_roll_back", "Nothing is live in this language.");
    return { retired: r.count };
  });
}

async function swapLive(templateId: string, locale: string, versionId: string, actorId: string) {
  return prisma.$transaction(async (tx) => {
    // Updating the template row locks it, so two publishes cannot both leave a live version.
    await tx.commsTemplate.update({ where: { id: templateId }, data: { updatedAt: new Date() } });
    const before = await tx.commsTemplateVersion.findFirst({ where: { templateId, locale, status: "PUBLISHED" }, select: { id: true, version: true } });
    await tx.commsTemplateVersion.updateMany({ where: { templateId, locale, status: "PUBLISHED", id: { not: versionId } }, data: { status: "RETIRED" } });
    const live = await tx.commsTemplateVersion.update({ where: { id: versionId }, data: { status: "PUBLISHED", publishedAt: new Date(), publishedById: actorId } });
    return { live, previous: before };
  });
}

/* ---------------- sending ---------------- */

export type TemplateData = Record<string, string | number | null | undefined>;
/** Values, or a function giving the values for the language of the version used (dates and day words differ per language). */
export type TemplateDataInput = TemplateData | ((locale: string) => TemplateData);

/**
 * The live version for a key, channel and locale (falling back to English),
 * filled with `data`. Null when nothing is published. Throws
 * `TemplateRenderError` when a required value is missing.
 */
export async function renderPublished(key: string, channel: TemplateChannel, locale: string, data: TemplateDataInput): Promise<(RenderedMessage & { versionId: string; locale: string }) | null> {
  const t = await prisma.commsTemplate.findUnique({
    where: { key_channel: { key, channel } },
    include: { versions: { where: { status: "PUBLISHED", locale: { in: [...new Set([locale, BASE_LOCALE])] } }, orderBy: { publishedAt: "desc" } } },
  });
  if (!t) return null;
  const v = t.versions.find((x) => x.locale === locale) ?? t.versions.find((x) => x.locale === BASE_LOCALE);
  if (!v) return null;
  const values = typeof data === "function" ? data(v.locale) : data;
  return { ...renderTemplate(channel, parseVariables(t.variables), v, values), versionId: v.id, locale: v.locale };
}

/**
 * What a code path sends: the published template when there is one and it
 * renders, otherwise the built-in text. A broken or missing template must
 * never stop a notice going out, so every failure falls back (and is logged).
 */
export async function renderWithFallback<F extends { subject?: string; title: string; body: string }>(
  key: string,
  channel: TemplateChannel,
  locale: string,
  data: TemplateDataInput,
  fallback: () => F,
): Promise<F & { source: "template" | "fallback"; versionId?: string }> {
  try {
    const r = await renderPublished(key, channel, locale, data);
    if (r && r.body.trim()) {
      const base = fallback();
      return { ...base, ...(r.subject ? { subject: r.subject } : {}), ...(r.title ? { title: r.title } : {}), body: r.body, source: "template", versionId: r.versionId };
    }
  } catch (err) {
    logger.warn({ err, key, channel, locale }, "comms template failed; using built-in text");
  }
  return { ...fallback(), source: "fallback" };
}
