import { prisma } from "@/lib/db/client";
import { createTtlCache } from "@/lib/cache/ttl";
import { DomainError } from "@/lib/api/domain-error";
import type { FeatureFlag } from "@/lib/generated/prisma/client";

/**
 * CON-011: feature flags and kill switches, set from the console.
 *
 * Every flag is declared here (typed key, kind, allowed scopes, default), so
 * the console cannot create a flag nobody reads. Rows in `feature_flags`
 * override the default, globally (scope "global") or for one tenant.
 *
 * - kill: on by default. Off globally wins over any tenant setting; a tenant
 *   can also be switched off on its own.
 * - feature: off by default (gradual rollout). A tenant setting wins over the
 *   global one.
 * - maintenance: global maintenance mode; on = every workspace is locked
 *   with the message (per-workspace maintenance stays in tenant settings,
 *   TEN-001).
 *
 * Reads are cached for 15 s per process; writes here invalidate at once,
 * other instances catch up within 15 s.
 */
export type FlagKind = "kill" | "feature" | "maintenance";
export type FlagScope = "global" | "tenant";
export type FlagDef = { kind: FlagKind; label: string; description: string; scopes: readonly FlagScope[]; default: boolean };

export const FLAGS = {
  signups: {
    kind: "kill",
    label: "Self-serve sign-ups",
    description: "New companies can create a workspace from the website. Off = the sign-up form refuses with a 'paused' message.",
    scopes: ["global"],
    default: true,
  },
  ai: {
    kind: "kill",
    label: "AI features",
    description: "AI wording for the morning brief and other AI help. Off = no model is called; the plain template is used instead.",
    scopes: ["global", "tenant"],
    default: true,
  },
  whatsapp: {
    kind: "kill",
    label: "WhatsApp sending",
    description: "Broadcasts may send WhatsApp messages (CON-006). Off = WhatsApp messages wait in the queue (nothing is dropped) until it is switched back on.",
    scopes: ["global"],
    default: true,
  },
  maintenance: {
    kind: "maintenance",
    label: "Maintenance mode (all workspaces)",
    description: "Locks every workspace (staff, mobile app and customer portal) with your message. The console stays open.",
    scopes: ["global"],
    default: false,
  },
  // ARCH-012: database row level security pilot (lib/db/rls.ts). Only takes
  // effect where the app connects as a database role that is subject to RLS.
  rls_notifications: {
    kind: "feature",
    label: "Database tenant wall: notifications",
    description: "Pilot. Notification reads that opt in also run under a database rule that only returns this workspace's rows. Off = the app's own tenant filter only.",
    scopes: ["global", "tenant"],
    default: false,
  },
  rls_client_invoicing: {
    kind: "feature",
    label: "Database tenant wall: customer invoices",
    description: "Pilot. Customer invoice reads that opt in also run under a database rule that only returns this workspace's rows. Off = the app's own tenant filter only.",
    scopes: ["global", "tenant"],
    default: false,
  },
  rls_ai: {
    kind: "feature",
    label: "Database tenant wall: AI",
    description: "Pilot. AI brief and settings reads that opt in also run under a database rule that only returns this workspace's rows. Off = the app's own tenant filter only.",
    scopes: ["global", "tenant"],
    default: false,
  },
} as const satisfies Record<string, FlagDef>;

export type FlagKey = keyof typeof FLAGS;
export const GLOBAL_SCOPE = "global";
export const DEFAULT_MAINTENANCE_MESSAGE = "OpsTrack is down for planned maintenance. Please try again shortly.";

export function isFlagKey(key: string): key is FlagKey {
  return Object.prototype.hasOwnProperty.call(FLAGS, key);
}

type Snapshot = { rows: Map<string, FeatureFlag> };
const cache = createTtlCache<Snapshot>({ ttlMs: 15_000, max: 1 });
const rowKey = (key: string, scope: string) => `${key}|${scope}`;

async function snapshot(): Promise<Snapshot> {
  return cache.getOrLoad("all", async () => {
    // Small table (flags × tenants with an override): read it whole.
    const rows = await prisma.featureFlag.findMany();
    return { rows: new Map(rows.map((r) => [rowKey(r.key, r.scope), r])) };
  });
}

export function invalidateFlags() {
  cache.clear();
}

/** Pure resolution, exported for tests. */
export function resolveFlag(def: FlagDef, global: boolean | undefined, tenant: boolean | undefined): boolean {
  if (def.kind === "kill") return (global ?? true) && (tenant ?? true);
  return tenant ?? global ?? def.default;
}

/**
 * Is `flag` on for this tenant (or platform-wide when tenantId is null)?
 * For a kill switch, true means the feature may run.
 */
export async function isFeatureEnabled(tenantId: string | null, flag: FlagKey): Promise<boolean> {
  const def: FlagDef = FLAGS[flag];
  const { rows } = await snapshot();
  const global = rows.get(rowKey(flag, GLOBAL_SCOPE))?.enabled;
  const tenant = tenantId && def.scopes.includes("tenant") ? rows.get(rowKey(flag, tenantId))?.enabled : undefined;
  return resolveFlag(def, global, tenant);
}

/** The global maintenance message while maintenance mode is on, else null. */
export async function globalMaintenance(): Promise<string | null> {
  const { rows } = await snapshot();
  const row = rows.get(rowKey("maintenance", GLOBAL_SCOPE));
  return row?.enabled ? row.message?.trim() || DEFAULT_MAINTENANCE_MESSAGE : null;
}

/** `tenant` is a workspace id or slug (staff type the slug); null = every workspace. */
export type SetFlagInput = { key: string; tenant: string | null; enabled: boolean; message?: string | null; actorId: string };

/** Upsert one flag row. Returns the row before (null if it was at its default) and after. */
export async function setFlag(input: SetFlagInput) {
  if (!isFlagKey(input.key)) throw new DomainError(404, "flag_not_found", "There is no such switch.");
  const def: FlagDef = FLAGS[input.key];
  if (!def.scopes.includes(input.tenant ? "tenant" : "global")) {
    throw new DomainError(400, "flag_scope_not_allowed", input.tenant ? "This switch can only be set for all workspaces." : "This switch can only be set per workspace.");
  }
  let tenantId: string | null = null;
  if (input.tenant) {
    const t = await prisma.tenant.findFirst({ where: { OR: [{ id: input.tenant }, { slug: input.tenant.toLowerCase() }] }, select: { id: true } });
    if (!t) throw new DomainError(404, "tenant_not_found", "Workspace not found.");
    tenantId = t.id;
  }
  const scope = tenantId ?? GLOBAL_SCOPE;
  const message = input.message?.trim() ? input.message.trim().slice(0, 500) : null;
  const before = await prisma.featureFlag.findUnique({ where: { key_scope: { key: input.key, scope } } });
  const after = await prisma.featureFlag.upsert({
    where: { key_scope: { key: input.key, scope } },
    create: { key: input.key, scope, tenantId, enabled: input.enabled, message, updatedById: input.actorId },
    update: { enabled: input.enabled, message, updatedById: input.actorId },
  });
  invalidateFlags();
  return { before, after };
}

/** Remove a row so the flag falls back to the global value or its default. */
export async function clearFlag(key: string, tenantId: string | null) {
  if (!isFlagKey(key)) throw new DomainError(404, "flag_not_found", "There is no such switch.");
  const scope = tenantId ?? GLOBAL_SCOPE;
  const before = await prisma.featureFlag.findUnique({ where: { key_scope: { key, scope } } });
  if (!before) throw new DomainError(404, "flag_not_set", "This switch is already at its default.");
  await prisma.featureFlag.delete({ where: { id: before.id } });
  invalidateFlags();
  return { before };
}

/** Console view: every declared flag with its global row and tenant overrides. */
export async function listFlags() {
  const rows = await prisma.featureFlag.findMany({ orderBy: { updatedAt: "desc" } });
  const tenantIds = [...new Set(rows.map((r) => r.tenantId).filter((id): id is string => !!id))];
  const tenants = new Map(
    (await prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true } })).map((t) => [t.id, t]),
  );
  return (Object.entries(FLAGS) as Array<[FlagKey, FlagDef]>).map(([key, def]) => {
    const global = rows.find((r) => r.key === key && r.scope === GLOBAL_SCOPE) ?? null;
    return {
      key,
      ...def,
      global: global ? { enabled: global.enabled, message: global.message, updatedAt: global.updatedAt.toISOString() } : null,
      effectiveGlobal: def.kind === "maintenance" ? !!global?.enabled : resolveFlag(def, global?.enabled, undefined),
      overrides: rows
        .filter((r) => r.key === key && r.scope !== GLOBAL_SCOPE)
        .map((r) => ({ tenantId: r.scope, tenantName: tenants.get(r.scope)?.name ?? r.scope, enabled: r.enabled, message: r.message, updatedAt: r.updatedAt.toISOString() })),
    };
  });
}
