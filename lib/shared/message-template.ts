import { z } from "zod";

/**
 * CON-007: message templates. Pure (no database), so the console editor runs
 * the same lint and preview as the server does before publishing.
 *
 * Syntax is deliberately tiny: `{{ name }}` placeholders, no logic. Values are
 * inserted as plain text; the e-mail shell escapes HTML, so a template cannot
 * be used to inject markup.
 */

export const TEMPLATE_LOCALES = ["en", "ha", "yo", "ig"] as const;
export type TemplateLocale = (typeof TEMPLATE_LOCALES)[number];
export const LOCALE_LABELS: Record<TemplateLocale, string> = { en: "English", ha: "Hausa", yo: "Yoruba", ig: "Igbo" };
/** Every published template must have this one; other locales fall back to it. */
export const BASE_LOCALE: TemplateLocale = "en";

export const TEMPLATE_CHANNELS = ["EMAIL", "SMS", "WHATSAPP", "IN_APP"] as const;
export type TemplateChannel = (typeof TEMPLATE_CHANNELS)[number];
export const CHANNEL_LABELS: Record<TemplateChannel, string> = { EMAIL: "E-mail", SMS: "SMS", WHATSAPP: "WhatsApp", IN_APP: "In-app" };

const NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;

export const TemplateVariableSchema = z.object({
  name: z.string().regex(NAME, "Use letters, digits and _ (start with a letter)."),
  description: z.string().trim().max(200).optional(),
  /** Every version must use it (e.g. the link the reader has to follow). */
  required: z.boolean().default(false),
  /** Used for previews and the lint's length checks. */
  sample: z.string().max(300).default(""),
});
export type TemplateVariable = z.infer<typeof TemplateVariableSchema>;

export function parseVariables(raw: unknown): TemplateVariable[] {
  const r = z.array(TemplateVariableSchema).safeParse(raw ?? []);
  return r.success ? r.data : [];
}

export type TemplateContent = { subject?: string | null; title?: string | null; body: string };
export type TemplateField = "subject" | "title" | "body";
export type LintIssue = { level: "error" | "warning"; field: TemplateField | "variables"; code: string; message: string };

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Names used in a piece of text, in order (repeats kept). Invalid names are returned too; the lint flags them. */
export function placeholdersIn(text: string | null | undefined): string[] {
  if (!text) return [];
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]);
}

/** Which fields a channel uses. SMS and WhatsApp carry the body only. */
export function fieldsFor(channel: TemplateChannel): TemplateField[] {
  switch (channel) {
    case "EMAIL":
      return ["subject", "title", "body"];
    case "IN_APP":
      return ["title", "body"];
    default:
      return ["body"];
  }
}

const LIMITS: Record<TemplateChannel, Partial<Record<TemplateField, number>>> = {
  EMAIL: { subject: 200, title: 200, body: 5000 },
  IN_APP: { title: 120, body: 1000 },
  SMS: { body: 918 }, // six SMS parts
  WHATSAPP: { body: 1024 },
};
const SMS_PART = 160;

/**
 * Unknown placeholders, unused required variables, broken braces and missing
 * fields are errors (publishing is refused); length hints are warnings. Lengths
 * are measured with the sample values filled in.
 */
export function lintTemplate(channel: TemplateChannel, variables: TemplateVariable[], content: TemplateContent): LintIssue[] {
  const issues: LintIssue[] = [];
  const declared = new Map(variables.map((v) => [v.name, v]));
  const seen = new Set<string>();
  for (const v of variables) {
    if (seen.has(v.name)) issues.push({ level: "error", field: "variables", code: "duplicate_variable", message: `The variable "${v.name}" is declared twice.` });
    seen.add(v.name);
  }

  const used = new Set<string>();
  const fields = fieldsFor(channel);
  for (const field of ["subject", "title", "body"] as const) {
    const text = content[field] ?? "";
    if (!fields.includes(field)) {
      if (text.trim()) issues.push({ level: "warning", field, code: "field_ignored", message: `${CHANNEL_LABELS[channel]} messages have no ${field}; it will not be sent.` });
      continue;
    }
    if (!text.trim()) {
      issues.push({ level: "error", field, code: "field_required", message: `Add a ${field}.` });
      continue;
    }
    for (const name of placeholdersIn(text)) {
      if (!NAME.test(name)) {
        issues.push({ level: "error", field, code: "bad_placeholder", message: `"{{${name}}}" is not a valid variable name.` });
      } else if (!declared.has(name)) {
        issues.push({ level: "error", field, code: "unknown_variable", message: `{{${name}}} is not one of this template's variables.` });
      } else {
        used.add(name);
      }
    }
    const rest = text.replace(PLACEHOLDER, "");
    if (rest.includes("{{") || rest.includes("}}")) issues.push({ level: "error", field, code: "unbalanced_braces", message: "A {{ or }} has no partner. Variables look like {{name}}." });
    if (field === "subject" && /[\r\n]/.test(text)) issues.push({ level: "error", field, code: "subject_newline", message: "The subject must be one line." });

    const filled = fill(text, declared, sampleData(variables), true);
    const max = LIMITS[channel][field];
    if (max && filled.length > max) issues.push({ level: "error", field, code: "too_long", message: `${filled.length} characters with sample values; the limit is ${max}.` });
    if (channel === "SMS" && field === "body" && filled.length > SMS_PART) {
      issues.push({ level: "warning", field, code: "sms_parts", message: `${filled.length} characters with sample values: sent as ${Math.ceil(filled.length / 153)} SMS parts.` });
    }
  }

  for (const v of variables) {
    if (v.required && !used.has(v.name)) issues.push({ level: "error", field: "variables", code: "missing_variable", message: `{{${v.name}}} is required but not used.` });
  }
  return issues;
}

export const hasErrors = (issues: LintIssue[]) => issues.some((i) => i.level === "error");

export function sampleData(variables: TemplateVariable[]): Record<string, string> {
  return Object.fromEntries(variables.map((v) => [v.name, v.sample || `[${v.name}]`]));
}

export class TemplateRenderError extends Error {
  constructor(
    readonly code: "missing_variable" | "unknown_variable",
    readonly variable: string,
  ) {
    super(`${code}: ${variable}`);
    this.name = "TemplateRenderError";
  }
}

function fill(text: string, declared: Map<string, TemplateVariable>, data: Record<string, string | number | null | undefined>, lenient: boolean): string {
  return text.replace(PLACEHOLDER, (whole, name: string) => {
    const v = declared.get(name);
    if (!v) {
      if (lenient) return whole;
      throw new TemplateRenderError("unknown_variable", name);
    }
    const value = data[name];
    if (value === undefined || value === null || value === "") {
      // Optional values may be absent (e.g. no invoice number yet); required ones may not.
      if (lenient || !v.required) return "";
      throw new TemplateRenderError("missing_variable", name);
    }
    return String(value);
  });
}

export type RenderedMessage = { subject: string | null; title: string | null; body: string };

/**
 * Fill a template. Strict by default: an undeclared placeholder or a missing
 * required value throws `TemplateRenderError` (callers fall back to built-in
 * text). `lenient` (previews) leaves unknown placeholders visible instead.
 */
export function renderTemplate(
  channel: TemplateChannel,
  variables: TemplateVariable[],
  content: TemplateContent,
  data: Record<string, string | number | null | undefined>,
  opts: { lenient?: boolean } = {},
): RenderedMessage {
  const declared = new Map(variables.map((v) => [v.name, v]));
  const fields = fieldsFor(channel);
  const one = (field: TemplateField) => (fields.includes(field) && content[field] ? fill(content[field]!, declared, data, !!opts.lenient) : null);
  const subject = one("subject");
  return {
    subject: subject === null ? null : subject.replace(/[\r\n]+/g, " ").trim(),
    title: one("title"),
    body: one("body") ?? "",
  };
}

/** What the console shows next to the editor: the message with sample values, plus the lint. */
export function previewTemplate(channel: TemplateChannel, variables: TemplateVariable[], content: TemplateContent, data?: Record<string, string>) {
  return { rendered: renderTemplate(channel, variables, content, data ?? sampleData(variables), { lenient: true }), issues: lintTemplate(channel, variables, content) };
}
