import { prisma } from "@/lib/db/client";
import { createTtlCache } from "@/lib/cache/ttl";
import { DomainError } from "@/lib/api/domain-error";
import type { FeatureFlag } from "@/lib/generated/prisma/client";
import { runWithContext } from "@/lib/db/tenant-context";

/**
 * CON-011: feature flags and kill switches, set from the console.
 *
 * Every flag is declared here (typed key, kind, allowed scopes, default), so
 * the console cannot create a flag nobody reads. Rows in `feature_flags`
 * override the default, globally (scope "global"), for every workspace on a
 * plan (scope "plan:<code>", tenantId null) or for one tenant.
 *
 * - kill: on by default. Off at any level (global, plan, tenant) wins.
 * - feature: off by default (gradual rollout). The most specific setting
 *   wins: tenant, then plan, then global.
 * - maintenance: global maintenance mode; on = every workspace is locked
 *   with the message (per-workspace maintenance stays in tenant settings,
 *   TEN-001).
 *
 * Reads are cached for 15 s per process; writes here invalidate at once,
 * other instances catch up within 15 s.
 */
export type FlagKind = "kill" | "feature" | "maintenance";
export type FlagScope = "global" | "plan" | "tenant";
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
    scopes: ["global", "plan", "tenant"],
    default: true,
  },
  whatsapp: {
    kind: "kill",
    label: "WhatsApp sending",
    description: "Broadcasts may send WhatsApp messages (CON-006). Off = WhatsApp messages wait in the queue (nothing is dropped) until it is switched back on.",
    scopes: ["global"],
    default: true,
  },
  // CON-011: online payments to the platform (Yusr invoice payment and credit top-up).
  payments: {
    kind: "kill",
    label: "Online payments",
    description: "Workspaces can start a Yusr payment (pay an invoice by transfer or card, top up credit). Off = paying is refused with a 'paused' message; paying from existing credit still works and nothing already paid is touched.",
    scopes: ["global", "plan", "tenant"],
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
    scopes: ["global", "plan", "tenant"],
    default: false,
  },
  rls_client_invoicing: {
    kind: "feature",
    label: "Database tenant wall: customer invoices",
    description: "Pilot. Customer invoice reads that opt in also run under a database rule that only returns this workspace's rows. Off = the app's own tenant filter only.",
    scopes: ["global", "plan", "tenant"],
    default: false,
  },
  rls_ai: {
    kind: "feature",
    label: "Database tenant wall: AI",
    description: "Pilot. AI brief and settings reads that opt in also run under a database rule that only returns this workspace's rows. Off = the app's own tenant filter only.",
    scopes: ["global", "plan", "tenant"],
    default: false,
  },
  // Q15 (FIN-011): NRS e-invoicing stays in test and demo workspaces until a provider is contracted.
  einvoice_test: {
    kind: "feature",
    label: "E-invoicing: test transport",
    description: "Test and demo workspaces only. The workspace may turn e-invoicing on with the test transport: invoices get STUB- IRNs and nothing is sent to NRS. Off = the test transport is refused on the live server (it is always allowed in development).",
    scopes: ["global", "plan", "tenant"],
    default: false,
  },
  einvoice_nrs: {
    kind: "feature",
    label: "E-invoicing: live NRS submission",
    description: "The workspace may send invoices to the real NRS e-invoicing API (validate, sign, confirm; real IRNs). Needs EINVOICE_TRANSPORT=nrs and the NRS keys on the server. Off = no live submission; invoices wait with a clear error.",
    scopes: ["global", "plan", "tenant"],
    default: false,
  },
} as const satisfies Record<string, FlagDef>;

export type FlagKey = keyof typeof FLAGS;
export const GLOBAL_SCOPE = "global";
export const PLAN_SCOPE_PREFIX = "plan:";
export const planScope = (code: string) => `${PLAN_SCOPE_PREFIX}${code}`;
const isPlanScope = (scope: string) => scope.startsWith(PLAN_SCOPE_PREFIX);
export const DEFAULT_MAINTENANCE_MESSAGE = "OpsTrack is down for planned maintenance. Please try again shortly.";

export function isFlagKey(key: string): key is FlagKey {
  return Object.prototype.hasOwnProperty.call(FLAGS, key);
}

type Snapshot = { rows: Map<string, FeatureFlag>; /** Flag keys that have at least one plan setting (only those need the tenant's plan). */ planKeys: Set<string> };
const cache = createTtlCache<Snapshot>({ ttlMs: 15_000, max: 1 });
const rowKey = (key: string, scope: string) => `${key}|${scope}`;

async function snapshot(): Promise<Snapshot> {
  return cache.getOrLoad("all", async () => {
    // Small table (flags × tenants with an override): read it whole.
    const rows = await prisma.featureFlag.findMany();
    return { rows: new Map(rows.map((r) => [rowKey(r.key, r.scope), r])), planKeys: new Set(rows.filter((r) => isPlanScope(r.scope)).map((r) => r.key)) };
  });
}

// A workspace's plan changes rarely; a minute of lag is fine for a switch.
const planCache = createTtlCache<string | null>({ ttlMs: 60_000, max: 5_000 });

/** The plan code a workspace is subscribed to (null = no subscription). Read in that workspace's own context. */
async function planCodeOf(tenantId: string): Promise<string | null> {
  return planCache.getOrLoad(tenantId, async () =>
    await runWithContext({ mode: "tenant-admin", tenantId }, async () => {
      const sub = await prisma.billingSubscription.findFirst({ where: { tenantId }, select: { planVersion: { select: { plan: { select: { code: true } } } } } });
      return sub?.planVersion.plan.code ?? null;
    }),
  );
}

export function invalidateFlags() {
  cache.clear();
  planCache.clear();
}

/** Pure resolution, exported for tests. `plan` is the setting for the workspace's plan, if any. */
export function resolveFlag(def: FlagDef, global: boolean | undefined, tenant: boolean | undefined, plan?: boolean): boolean {
  if (def.kind === "kill") return (global ?? true) && (plan ?? true) && (tenant ?? true);
  return tenant ?? plan ?? global ?? def.default;
}

/**
 * Is `flag` on for this tenant (or platform-wide when tenantId is null)?
 * For a kill switch, true means the feature may run.
 */
export async function isFeatureEnabled(tenantId: string | null, flag: FlagKey): Promise<boolean> {
  const def: FlagDef = FLAGS[flag];
  const { rows, planKeys } = await snapshot();
  const global = rows.get(rowKey(flag, GLOBAL_SCOPE))?.enabled;
  const tenant = tenantId && def.scopes.includes("tenant") ? rows.get(rowKey(flag, tenantId))?.enabled : undefined;
  let plan: boolean | undefined;
  if (tenantId && def.scopes.includes("plan") && planKeys.has(flag)) {
    const code = await planCodeOf(tenantId).catch(() => null);
    plan = code ? rows.get(rowKey(flag, planScope(code)))?.enabled : undefined;
  }
  return resolveFlag(def, global, tenant, plan);
}

/** The global maintenance message while maintenance mode is on, else null. */
export async function globalMaintenance(): Promise<string | null> {
  const { rows } = await snapshot();
  const row = rows.get(rowKey("maintenance", GLOBAL_SCOPE));
  return row?.enabled ? row.message?.trim() || DEFAULT_MAINTENANCE_MESSAGE : null;
}

/** `tenant` is a workspace id or slug (staff type the slug); `plan` a plan code; neither = every workspace. */
export type SetFlagInput = { key: string; tenant: string | null; plan?: string | null; enabled: boolean; message?: string | null; actorId: string };

/** The row scope for a target: a tenant id, "plan:<code>" or "global". */
async function scopeFor(def: FlagDef, tenant: string | null | undefined, plan: string | null | undefined): Promise<{ scope: string; tenantId: string | null }> {
  if (tenant && plan) throw new DomainError(400, "validation_error", "Pick a workspace or a plan, not both.");
  const level: FlagScope = tenant ? "tenant" : plan ? "plan" : "global";
  if (!def.scopes.includes(level)) {
    const allowed = def.scopes.map((x) => (x === "global" ? "all workspaces" : x === "plan" ? "a plan" : "one workspace")).join(" or ");
    throw new DomainError(400, "flag_scope_not_allowed", `This switch can only be set for ${allowed}.`);
  }
  if (tenant) {
    const t = await prisma.tenant.findFirst({ where: { OR: [{ id: tenant }, { slug: tenant.toLowerCase() }] }, select: { id: true } });
    if (!t) throw new DomainError(404, "tenant_not_found", "Workspace not found.");
    return { scope: t.id, tenantId: t.id };
  }
  if (plan) {
    const p = await prisma.billingPlan.findUnique({ where: { code: plan.trim().toLowerCase() }, select: { code: true } });
    if (!p) throw new DomainError(404, "plan_not_found", "There is no plan with that code.");
    return { scope: planScope(p.code), tenantId: null };
  }
  return { scope: GLOBAL_SCOPE, tenantId: null };
}

/** Upsert one flag row. Returns the row before (null if it was at its default) and after. */
export async function setFlag(input: SetFlagInput) {
  if (!isFlagKey(input.key)) throw new DomainError(404, "flag_not_found", "There is no such switch.");
  const def: FlagDef = FLAGS[input.key];
  const { scope, tenantId } = await scopeFor(def, input.tenant, input.plan);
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

/** Remove a row so the flag falls back to the plan or global value, or its default. */
export async function clearFlag(key: string, tenantId: string | null, planCode?: string | null) {
  if (!isFlagKey(key)) throw new DomainError(404, "flag_not_found", "There is no such switch.");
  const scope = tenantId ?? (planCode ? planScope(planCode.trim().toLowerCase()) : GLOBAL_SCOPE);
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
  const planCodes = [...new Set(rows.filter((r) => isPlanScope(r.scope)).map((r) => r.scope.slice(PLAN_SCOPE_PREFIX.length)))];
  const [tenantRows, planRows] = await Promise.all([
    prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, slug: true } }),
    planCodes.length ? prisma.billingPlan.findMany({ where: { code: { in: planCodes } }, select: { code: true, name: true } }) : Promise.resolve([]),
  ]);
  const tenants = new Map(tenantRows.map((t) => [t.id, t]));
  const plans = new Map(planRows.map((p) => [p.code, p.name]));
  return (Object.entries(FLAGS) as Array<[FlagKey, FlagDef]>).map(([key, def]) => {
    const global = rows.find((r) => r.key === key && r.scope === GLOBAL_SCOPE) ?? null;
    return {
      key,
      ...def,
      global: global ? { enabled: global.enabled, message: global.message, updatedAt: global.updatedAt.toISOString() } : null,
      effectiveGlobal: def.kind === "maintenance" ? !!global?.enabled : resolveFlag(def, global?.enabled, undefined),
      planOverrides: rows
        .filter((r) => r.key === key && isPlanScope(r.scope))
        .map((r) => {
          const code = r.scope.slice(PLAN_SCOPE_PREFIX.length);
          return { planCode: code, planName: plans.get(code) ?? code, enabled: r.enabled, updatedAt: r.updatedAt.toISOString() };
        }),
      overrides: rows
        .filter((r) => r.key === key && r.scope !== GLOBAL_SCOPE && !isPlanScope(r.scope))
        .map((r) => ({ tenantId: r.scope, tenantName: tenants.get(r.scope)?.name ?? r.scope, enabled: r.enabled, message: r.message, updatedAt: r.updatedAt.toISOString() })),
    };
  });
}
