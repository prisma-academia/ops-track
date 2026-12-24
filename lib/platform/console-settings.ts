import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { ipInCidrs, normaliseCidr } from "@/lib/net/cidr";
import { ConsoleSecuritySchema, LEGAL_DOC_LABELS, LEGAL_DOCS, type ConsoleSecurity, type LegalDocuments, type LegalVersion, type LegalVersionInput, type MfaPolicy } from "./console-settings-shared";

export * from "./console-settings-shared";

/**
 * CON-001 / CON-014: console settings kept in PlatformSetting rows.
 * - `console.security`: who must use two-step sign-in, and an optional IP
 *   allowlist. Q5 (owner decision 2026-12-24): two-step sign-in is required
 *   for console owners (super admins) by default, optional for other staff;
 *   the IP allowlist stays empty until an owner sets it.
 * - `legal.documents`: published versions of the terms, privacy notice and DPA.
 * Platform context.
 */

const SECURITY_KEY = "console.security";
const DEFAULT_SECURITY: ConsoleSecurity = { mfaPolicy: "owners", ipAllowlist: [] };
const TTL_MS = 15_000;
let cached: { at: number; value: ConsoleSecurity } | null = null;

type SettingsReader = { platformSetting: { findUnique: (args: { where: { key: string } }) => PromiseLike<{ value: unknown } | null> } };

/** Cached 15 s per process: every console request reads it. */
export async function getConsoleSecurity(now = Date.now(), db: SettingsReader = prisma): Promise<ConsoleSecurity> {
  if (cached && now - cached.at < TTL_MS) return cached.value;
  let value = DEFAULT_SECURITY;
  try {
    const row = await db.platformSetting.findUnique({ where: { key: SECURITY_KEY } });
    const parsed = ConsoleSecuritySchema.partial().safeParse(row?.value ?? {});
    if (parsed.success) value = { ...DEFAULT_SECURITY, ...parsed.data };
  } catch {
    // Settings unreadable (e.g. before migration): the defaults apply (owners enrol; no allowlist).
  }
  cached = { at: now, value };
  return value;
}

export function clearConsoleSecurityCache() {
  cached = null;
}

export function mfaRequiredFor(policy: MfaPolicy, user: { isSuperAdmin: boolean }): boolean {
  return policy === "all" || (policy === "owners" && user.isSuperAdmin);
}

/** Break-glass: CONSOLE_IP_ALLOWLIST_OFF=true on the server ignores the allowlist (documented in the settings page). */
export function allowlistActive(settings: ConsoleSecurity, env: Record<string, string | undefined> = process.env): boolean {
  return settings.ipAllowlist.length > 0 && env.CONSOLE_IP_ALLOWLIST_OFF !== "true";
}

/** An unknown client IP is refused while the allowlist is on (fail closed). */
export function consoleIpAllowed(settings: ConsoleSecurity, ip: string | null, env: Record<string, string | undefined> = process.env): boolean {
  return !allowlistActive(settings, env) || ipInCidrs(ip, settings.ipAllowlist);
}

/**
 * Save the security policy. Refuses a list that would shut out the person
 * saving it, and a two-step requirement that already applies to them while
 * they have not set it up: both would lock the owner out of their own console.
 */
export async function setConsoleSecurity(
  input: ConsoleSecurity,
  actor: { userId: string; isSuperAdmin: boolean; mfaOn: boolean; ip: string | null },
): Promise<{ before: ConsoleSecurity; after: ConsoleSecurity }> {
  const before = await getConsoleSecurity(0);
  const list: string[] = [];
  for (const entry of input.ipAllowlist) {
    const n = normaliseCidr(entry);
    if (!n) throw new DomainError(400, "invalid_cidr", `"${entry}" is not an IP address or range (for example 203.0.113.0/24).`);
    if (!list.includes(n)) list.push(n);
  }
  const after: ConsoleSecurity = { mfaPolicy: input.mfaPolicy, ipAllowlist: list };
  if (list.length > 0 && !ipInCidrs(actor.ip, list)) {
    throw new DomainError(409, "allowlist_excludes_you", `Your current address (${actor.ip ?? "unknown"}) is not in the list. Add it first so you don't lock yourself out.`);
  }
  if (mfaRequiredFor(after.mfaPolicy, actor) && !actor.mfaOn) {
    throw new DomainError(409, "enrol_mfa_first", "Turn on two-step sign-in for your own account (My security) before requiring it.");
  }
  await prisma.platformSetting.upsert({
    where: { key: SECURITY_KEY },
    create: { key: SECURITY_KEY, value: after, updatedById: actor.userId },
    update: { value: after, updatedById: actor.userId },
  });
  cached = null;
  return { before, after };
}

/** Whether a staff member has two-step sign-in on (setConsoleSecurity refuses to require it otherwise). */
export async function staffMfaOn(userId: string): Promise<boolean> {
  const me = await prisma.platformUser.findUniqueOrThrow({ where: { id: userId }, select: { mfaEnabledAt: true } });
  return !!me.mfaEnabledAt;
}

// ---------------------------------------------------------------- legal documents

const LEGAL_KEY = "legal.documents";
const HISTORY = 20;

const StoredLegal = z.record(z.string(), z.array(z.object({ version: z.string(), effectiveFrom: z.string(), url: z.string().optional(), note: z.string().optional(), publishedAt: z.string(), publishedById: z.string() })));

/** Versions per document, newest first. */
export async function getLegalDocuments(): Promise<LegalDocuments> {
  const row = await prisma.platformSetting.findUnique({ where: { key: LEGAL_KEY } });
  const parsed = StoredLegal.safeParse(row?.value ?? {});
  const stored = parsed.success ? parsed.data : {};
  return Object.fromEntries(LEGAL_DOCS.map((d) => [d, stored[d] ?? []])) as LegalDocuments;
}

/** Publish a new version. Versions are never edited or removed, only added (kept: last 20). */
export async function publishLegalVersion(input: z.infer<typeof LegalVersionInput>, publishedById: string, now = new Date()) {
  const docs = await getLegalDocuments();
  const list = docs[input.document];
  if (list.some((v) => v.version === input.version)) {
    throw new DomainError(409, "legal_version_exists", `Version ${input.version} of the ${LEGAL_DOC_LABELS[input.document].toLowerCase()} already exists.`);
  }
  const entry: LegalVersion = {
    version: input.version,
    effectiveFrom: input.effectiveFrom,
    ...(input.url ? { url: input.url } : {}),
    ...(input.note ? { note: input.note } : {}),
    publishedAt: now.toISOString(),
    publishedById,
  };
  const next: LegalDocuments = { ...docs, [input.document]: [entry, ...list].slice(0, HISTORY) };
  await prisma.platformSetting.upsert({
    where: { key: LEGAL_KEY },
    create: { key: LEGAL_KEY, value: next, updatedById: publishedById },
    update: { value: next, updatedById: publishedById },
  });
  return entry;
}

// ---------------------------------------------------------------- integrations

export type IntegrationStatus = { key: string; label: string; purpose: string; configured: boolean };

/**
 * Whether each integration has its settings, read from the server
 * environment. Only yes/no leaves this function: never a value.
 */
export function integrationStatus(env: Record<string, string | undefined> = process.env): IntegrationStatus[] {
  const set = (...names: string[]) => names.every((n) => (env[n] ?? "").trim().length > 0);
  return [
    { key: "smtp", label: "Email (SMTP)", purpose: "Invites, password resets, receipts", configured: set("SMTP_HOST", "SMTP_USER", "SMTP_PASS") },
    { key: "resend", label: "Email API (Resend)", purpose: "Alternative email sender", configured: set("RESEND_API_KEY") },
    { key: "storage", label: "File storage (S3)", purpose: "Uploads, documents and exports", configured: set("S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY") },
    { key: "redis", label: "Redis", purpose: "Rate limits, caches and background jobs", configured: set("REDIS_URL") },
    { key: "yusr", label: "Payments (Yusr)", purpose: "Subscription payments and webhooks", configured: set("YUSR_SECRET_KEY", "YUSR_WEBHOOK_SECRET") },
    { key: "yusr_settlement", label: "Yusr settlement account", purpose: "Where collected payments settle", configured: set("YUSR_SETTLEMENT_ACCOUNT") },
    { key: "sentry", label: "Error tracking (GlitchTip / Sentry)", purpose: "Crash and error reports", configured: set("SENTRY_DSN") },
    { key: "turnstile", label: "Bot check (Turnstile)", purpose: "Sign-up and demo form protection", configured: set("TURNSTILE_SECRET_KEY") },
    { key: "ai", label: "AI assistant", purpose: "Morning brief and AI features", configured: set("ANTHROPIC_API_KEY") && env.AI_ENABLED === "true" },
    { key: "secrets_key", label: "Secret encryption key", purpose: "Encrypts stored secrets such as authenticator seeds", configured: set("SECRETS_ENCRYPTION_KEY") },
    { key: "cron", label: "Scheduled jobs secret", purpose: "Protects the cron endpoints", configured: set("CRON_SECRET") },
    { key: "ntfy", label: "Ops alerts (ntfy)", purpose: "Push alerts to the on-call phone", configured: set("NTFY_URL", "NTFY_TOPIC") },
    { key: "backups", label: "Database backup check", purpose: "Alerts when the newest database backup is missing or old", configured: set("BACKUP_S3_BUCKET") },
    { key: "nrs_einvoice", label: "NRS e-invoicing", purpose: "Live IRNs and QR codes from the NRS e-invoicing API (per workspace: console switch einvoice_nrs)", configured: (env.EINVOICE_TRANSPORT ?? "").trim().toLowerCase() === "nrs" && set("NRS_EINVOICE_API_KEY", "NRS_EINVOICE_API_SECRET", "NRS_EINVOICE_PUBLIC_KEY", "NRS_EINVOICE_CERTIFICATE") },
  ];
}
