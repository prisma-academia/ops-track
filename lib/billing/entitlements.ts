import { z } from "zod";

/**
 * BIL-005: entitlements = plan version + add-ons + staff overrides.
 * Limits are counts; null means unlimited.
 */
export const LIMIT_KEYS = ["stations", "trucks", "users", "clients", "aiCredits"] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

const limit = z.number().int().nonnegative().nullable();

export const EntitlementsSchema = z.object({
  stations: limit.default(null),
  trucks: limit.default(null),
  users: limit.default(null),
  clients: limit.default(null),
  aiCredits: limit.default(null),
  modules: z.array(z.enum(["STATION", "FLEET"])).default(["STATION", "FLEET"]),
  features: z.record(z.string(), z.boolean()).default({}),
});
export type Entitlements = z.infer<typeof EntitlementsSchema>;

// Explicit (not EntitlementsSchema.partial()): zod 4 keeps .default() under
// partial(), which would turn every absent override into "unlimited".
export const OverridesSchema = z.object({
  stations: limit.optional(),
  trucks: limit.optional(),
  users: limit.optional(),
  clients: limit.optional(),
  aiCredits: limit.optional(),
  modules: z.array(z.enum(["STATION", "FLEET"])).optional(),
  features: z.record(z.string(), z.boolean()).optional(),
});

export function parseEntitlements(raw: unknown): Entitlements {
  const r = EntitlementsSchema.safeParse(raw ?? {});
  // A malformed catalogue row must not lock anyone out: fall back to unlimited.
  return r.success ? r.data : EntitlementsSchema.parse({});
}

export function computeEntitlements(input: {
  plan: unknown;
  addons?: Array<{ entitlementKey: string; quantity: number }>;
  overrides?: unknown;
}): Entitlements {
  const e = parseEntitlements(input.plan);
  for (const a of input.addons ?? []) {
    if ((LIMIT_KEYS as readonly string[]).includes(a.entitlementKey)) {
      const k = a.entitlementKey as LimitKey;
      if (e[k] !== null) e[k] = (e[k] as number) + Math.max(0, a.quantity);
    } else if (a.quantity > 0) {
      e.features[a.entitlementKey] = true;
    }
  }
  const o = OverridesSchema.safeParse(input.overrides ?? {});
  if (o.success) {
    for (const k of LIMIT_KEYS) if (o.data[k] !== undefined) e[k] = o.data[k] as number | null;
    if (o.data.modules) e.modules = o.data.modules;
    if (o.data.features) e.features = { ...e.features, ...o.data.features };
  }
  return e;
}

export type LimitCheck = { ok: true } | { ok: false; key: LimitKey; limit: number; used: number };

/** Can `adding` more of `key` be created when `used` already exist? */
export function checkLimit(e: Entitlements, key: LimitKey, used: number, adding = 1): LimitCheck {
  const l = e[key];
  if (l === null || used + adding <= l) return { ok: true };
  return { ok: false, key, limit: l, used };
}
