import { z } from "zod";
import {
  DEFAULT_COMPANY_LOSS_TYPES,
  fleetSettingsSchema,
  type FleetSettings,
} from "@/lib/fleet/fleet-settings";

export type { FleetSettings };
export { fleetSettingsSchema };

/**
 * Typed schema for `Tenant.settingsJson` (PRD §5.8). Stored in the existing
 * JSON column — no migration. Reads never throw: unknown/legacy shapes fall
 * back to defaults and unknown keys are stripped.
 */

export const MODULE_KEYS = [
  "users",
  "clients",
  "roles",
  "templates",
  "activity",
  "stations",
  "operations",
  "tickets",
  "customers",
  "fleet",
] as const;

export type ModuleKey = (typeof MODULE_KEYS)[number];

export const DEFAULT_PRIMARY_COLOR = "#0f172a";

export const tenantSettingsSchema = z.object({
  logoKey: z.string().min(1).max(300).optional(),
  backgroundKey: z.string().min(1).max(300).optional(),
  signatureKey: z.string().min(1).max(300).optional(),
  primaryColor: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Must be a hex color like #1e293b")
    .default(DEFAULT_PRIMARY_COLOR),
  timezone: z.string().min(1).max(64).default("UTC"),
  locale: z.string().min(2).max(10).default("en"),
  currency: z.string().length(3).default("USD"),
  enabledModules: z.array(z.enum(MODULE_KEYS)).default([...MODULE_KEYS]),
  varianceThreshold: z.number().min(0).default(0),
  blockOnUnresolvedVariance: z.boolean().default(false),
  /** Flat fee (tenant currency) for origin-to-depot transport leg payouts */
  originToDepotFee: z.number().min(0).default(0),
  /**
   * Owner consent to show the company logo on the public OpsTrack website
   * (PLAT-004). Off by default: no customer brand is shown without consent.
   */
  showOnLanding: z.boolean().default(false),

  // ── Platform-controlled capacity limits ──────────────────────────────────
  /** Max number of users allowed for this tenant (enforced during trial) */
  maxUsers: z.number().int().min(1).default(50),
  /** Max number of stations allowed (enforced during trial) */
  maxStations: z.number().int().min(1).default(10),
  /** Max number of partner (EXTERNAL) organisations allowed; the internal one is free (Q22) */
  maxOrganizations: z.number().int().min(1).default(5),

  // ── Platform-controlled feature gates ────────────────────────────────────
  /** Allow tenant's client-facing portal to operate */
  allowClientPortal: z.boolean().default(true),
  /** Allow tenant to generate API keys */
  allowApiAccess: z.boolean().default(false),
  /** Lock tenant out with a maintenance message (platform override) */
  maintenanceMode: z.boolean().default(false),
  /** Custom message shown when maintenanceMode is true */
  maintenanceMessage: z.string().max(500).default("This workspace is temporarily unavailable. Please contact support."),
  fleet: fleetSettingsSchema.default({
    shortageDeductionBasis: "LANDED_COST",
    companyLossTypes: [...DEFAULT_COMPANY_LOSS_TYPES],
    defaultSupplierShortageParty: "TRANSPORTER",
    requireSupplierTypeForOrders: false,
    useAttributionPnL: false,
  }),
  /**
   * SS-002: what the owner told the sign-up wizard (business type, size, the
   * plan suggested and the one they picked). Informational: used to pre-select
   * the plan on the billing page and by the console; never a limit.
   */
  signupProfile: z
    .object({
      businessType: z.string().max(40).optional(),
      stations: z.number().int().min(0).optional(),
      trucks: z.number().int().min(0).optional(),
      suggestedPlan: z.string().max(40).optional(),
      chosenPlan: z.string().max(40).optional(),
    })
    .optional()
    .catch(undefined),
});


export type TenantSettings = z.infer<typeof tenantSettingsSchema>;

/**
 * Settings only the platform console may change: capacity caps, feature gates,
 * maintenance and module access (a plan entitlement). The tenant settings API
 * refuses them, otherwise a tenant admin could lift their own limits.
 */
export const PLATFORM_MANAGED_SETTING_KEYS = [
  "maxUsers",
  "maxStations",
  "maxOrganizations",
  "allowClientPortal",
  "allowApiAccess",
  "maintenanceMode",
  "maintenanceMessage",
  "enabledModules",
] as const;

/** The platform-managed keys present in a raw settings patch (empty when none). */
export function platformManagedKeysIn(patch: unknown): string[] {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return [];
  return PLATFORM_MANAGED_SETTING_KEYS.filter((k) => Object.prototype.hasOwnProperty.call(patch, k));
}

/** Parse stored settings, applying defaults and never throwing. */
export function parseTenantSettings(json: unknown): TenantSettings {
  const raw = json && typeof json === "object" ? (json as Record<string, unknown>) : {};
  const withFleet = {
    ...raw,
    fleet: fleetSettingsSchema.safeParse(raw.fleet ?? {}).success
      ? raw.fleet
      : {},
  };
  const result = tenantSettingsSchema.safeParse(withFleet);
  if (result.success) return result.data;
  // Legacy / malformed: return schema defaults.
  return tenantSettingsSchema.parse({});
}

export function getFleetSettings(settings: TenantSettings): FleetSettings {
  return settings.fleet;
}
