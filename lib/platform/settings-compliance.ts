import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { ComplianceSettingsSchema, DEFAULT_COMPLIANCE_SETTINGS, type ComplianceSettings, type ComplianceSettingsView, type EInvoiceMode } from "./settings-compliance-shared";

export * from "./settings-compliance-shared";

/**
 * Compliance settings (owner request 2026-12-24): one PlatformSetting row,
 * key `compliance.settings`. Read by the retention job, the tenant deletion
 * job, legal acceptance, document and export links, the bank matcher and the
 * NRS e-invoice service. Missing or unreadable values fall back to the
 * defaults (today's behaviour). Changed on the console's Settings → Compliance
 * page (owners, fresh two-step code, audited). Platform context; worker-safe.
 */
export const COMPLIANCE_SETTINGS_KEY = "compliance.settings";

const TTL_MS = 15_000;
let cached: { at: number; value: ComplianceSettings; updatedAt: string | null; updatedById: string | null } | null = null;

type Section = keyof ComplianceSettings;

/** Stored JSON → complete settings; a section that doesn't parse falls back to its default. */
export function resolveComplianceSettings(stored: unknown): ComplianceSettings {
  const raw = stored && typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const out = { ...DEFAULT_COMPLIANCE_SETTINGS } as Record<Section, unknown>;
  const shape = ComplianceSettingsSchema.shape;
  for (const key of Object.keys(shape) as Section[]) {
    if (!(key in raw)) continue;
    const def = DEFAULT_COMPLIANCE_SETTINGS[key];
    const value = def && typeof def === "object" && !Array.isArray(def) && raw[key] && typeof raw[key] === "object" ? { ...def, ...(raw[key] as object) } : raw[key];
    const parsed = shape[key].safeParse(value);
    if (parsed.success) out[key] = parsed.data;
  }
  return out as ComplianceSettings;
}

/** `now` 0 reads fresh (console page, after a save). */
async function load(now: number) {
  if (now !== 0 && cached && now - cached.at < TTL_MS && now >= cached.at) return cached;
  const at = now || Date.now();
  let next: NonNullable<typeof cached> = { at, value: DEFAULT_COMPLIANCE_SETTINGS, updatedAt: null, updatedById: null };
  try {
    const row = await prisma.platformSetting.findFirst({ where: { key: COMPLIANCE_SETTINGS_KEY } });
    if (row) next = { at, value: resolveComplianceSettings(row.value), updatedAt: row.updatedAt.toISOString(), updatedById: row.updatedById };
  } catch {
    // Settings unreadable (e.g. before migration): the defaults apply.
  }
  cached = next;
  return next;
}

/** The settings in force (cached 15 s per process). */
export async function getComplianceSettings(now = Date.now()): Promise<ComplianceSettings> {
  return (await load(now)).value;
}

export function clearComplianceSettingsCache() {
  cached = null;
}

function envHardDelete(env: Record<string, string | undefined>): "on" | "off" | null {
  const v = (env.TENANT_HARD_DELETE ?? "").trim().toLowerCase();
  return v === "on" ? "on" : v === "off" ? "off" : null;
}

/**
 * Q13: whether the tenant-deletion job carries out deletions. The console
 * setting decides; the server's TENANT_HARD_DELETE stays as an override
 * ("off" stops it whatever the setting says, "on" keeps the older
 * per-environment switch working).
 */
export function hardDeleteActiveFor(settings: ComplianceSettings, env: Record<string, string | undefined> = process.env): boolean {
  const e = envHardDelete(env);
  if (e === "off") return false;
  if (e === "on") return true;
  return settings.hardDelete.enabled;
}

export async function hardDeleteActive(env: Record<string, string | undefined> = process.env): Promise<boolean> {
  return hardDeleteActiveFor(await getComplianceSettings(), env);
}

/** The settings plus who changed them and how hard delete stands on this server (console page and API). */
export async function complianceSettingsView(env: Record<string, string | undefined> = process.env): Promise<ComplianceSettingsView> {
  const c = await load(0);
  return { ...c.value, updatedAt: c.updatedAt, updatedById: c.updatedById, hardDeleteActive: hardDeleteActiveFor(c.value, env), hardDeleteEnv: envHardDelete(env) };
}

/**
 * Q15: what a workspace may do with NRS e-invoicing.
 *  - `off`: nothing is sent, and the workspace can't switch it on;
 *  - `test`: only test connections (the stub; a provider's sandbox);
 *  - `live`: the live provider is allowed too.
 */
export type EInvoiceAccess = "off" | "test" | "live";

export function eInvoiceAccessFor(settings: ComplianceSettings, tenantId: string): EInvoiceAccess {
  const mode: EInvoiceMode = settings.eInvoicing.mode;
  if (mode === "off") return "off";
  if (mode === "production" && settings.eInvoicing.productionTenantIds.includes(tenantId)) return "live";
  return "test";
}

export async function eInvoiceAccess(tenantId: string): Promise<EInvoiceAccess> {
  return eInvoiceAccessFor(await getComplianceSettings(), tenantId);
}

const todayUtc = (now: Date) => now.toISOString().slice(0, 10);

/**
 * Save the settings. Turning hard delete on needs the day counsel confirmed
 * the retention rules and the day the last restore drill passed, neither in
 * the future. Workspaces on the production list must exist.
 */
export async function setComplianceSettings(input: ComplianceSettings, actorId: string, now = new Date()): Promise<{ before: ComplianceSettingsView; after: ComplianceSettingsView }> {
  const before = await complianceSettingsView();
  const today = todayUtc(now);
  const hd = input.hardDelete;
  if (hd.enabled) {
    if (!hd.counselConfirmedOn || !hd.restoreDrillOn) {
      throw new DomainError(400, "hard_delete_evidence_required", "To switch hard delete on, enter the day counsel confirmed the retention rules and the day the last restore drill passed.");
    }
    if (hd.counselConfirmedOn > today || hd.restoreDrillOn > today) {
      throw new DomainError(400, "hard_delete_evidence_required", "The counsel and restore drill dates can't be in the future.");
    }
  }
  const ids = [...new Set(input.eInvoicing.productionTenantIds.map((s) => s.trim()).filter(Boolean))];
  if (ids.length) {
    const found = await prisma.tenant.findMany({ where: { id: { in: ids } }, select: { id: true } });
    const known = new Set(found.map((t) => t.id));
    const missing = ids.filter((id) => !known.has(id));
    if (missing.length) throw new DomainError(400, "validation_error", `Unknown workspace${missing.length === 1 ? "" : "s"}: ${missing.slice(0, 5).join(", ")}.`);
  }
  const value: ComplianceSettings = { ...input, eInvoicing: { mode: input.eInvoicing.mode, productionTenantIds: ids } };
  await prisma.platformSetting.upsert({
    where: { key: COMPLIANCE_SETTINGS_KEY },
    create: { key: COMPLIANCE_SETTINGS_KEY, value, updatedById: actorId },
    update: { value, updatedById: actorId },
  });
  cached = null;
  return { before, after: await complianceSettingsView() };
}

/** Workspaces to choose from for the production list (console page). */
export async function workspaceChoices(): Promise<Array<{ id: string; name: string; slug: string }>> {
  return prisma.tenant.findMany({ where: { status: { not: "PENDING_DELETION" } }, select: { id: true, name: true, slug: true }, orderBy: { name: "asc" }, take: 1000 });
}
