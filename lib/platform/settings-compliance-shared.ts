import { z } from "zod";

/**
 * Compliance settings (owner request 2026-12-24, Q4 / Q13 / Q15 / Q28 / Q29):
 * the values that wait on an outside confirmation (counsel, the accountant,
 * NRS, a restore drill) are console settings, not code. Shapes, defaults and
 * labels only: safe for client components (no database).
 *
 * Every default equals the behaviour before these settings existed.
 */

export const EINVOICE_MODES = ["off", "sandbox", "production"] as const;
export type EInvoiceMode = (typeof EINVOICE_MODES)[number];
export const EINVOICE_MODE_LABELS: Record<EInvoiceMode, string> = {
  off: "Off: nothing is sent and workspaces can't switch it on",
  sandbox: "Sandbox: workspaces may switch it on; only test connections are used (default)",
  production: "Production: listed workspaces use the live provider; the others stay on test connections",
};

const isoDay = z.iso.date();

export const ComplianceSettingsSchema = z.strictObject({
  retention: z.strictObject({
    /** Q13: years invoices and ledger records are kept after their period (retained invoices of a deleted workspace). */
    recordYears: z.number().int().min(6).max(20),
    /** Audit log rows older than this many years are removed by the daily retention job; 0 = keep for ever. The database refuses anything under 2. */
    auditLogYears: z.number().int().min(0).max(20).refine((n) => n === 0 || n >= 2, "Keep audit rows at least 2 years, or 0 to keep them for ever."),
  }),
  hardDelete: z.strictObject({
    /** Q13: carry out workspace deletions once the cooling-off has ended. */
    enabled: z.boolean(),
    /** The day counsel confirmed the retention rules (required to switch on). */
    counselConfirmedOn: isoDay.nullable(),
    /** The day the last restore drill passed (required to switch on). */
    restoreDrillOn: isoDay.nullable(),
  }),
  /** Q4: a data request erase keeps a customer company's business name, RC number and TIN (needed on invoices). */
  dsrKeepsBuyerTaxIdentity: z.boolean(),
  /** Q28: days a new legal document version only shows a banner before owners must accept it. */
  legalGraceDays: z.number().int().min(0).max(180),
  /** Q29: how long workspace export and shared document links work, in days. */
  shareLinkDays: z.number().int().min(1).max(30),
  eInvoicing: z.strictObject({
    /** Q15: NRS e-invoicing on this platform. */
    mode: z.enum(EINVOICE_MODES),
    /** Q15: workspaces (ids) allowed on the live provider when the mode is production. */
    productionTenantIds: z.array(z.string().trim().min(1).max(64)).max(500),
  }),
  /** FIN-007: "apply confident matches" applies a bank-line suggestion from this confidence (0–100). */
  bankMatchThreshold: z.number().int().min(50).max(100),
});
export type ComplianceSettings = z.infer<typeof ComplianceSettingsSchema>;

export const DEFAULT_COMPLIANCE_SETTINGS: ComplianceSettings = {
  retention: { recordYears: 6, auditLogYears: 0 },
  hardDelete: { enabled: false, counselConfirmedOn: null, restoreDrillOn: null },
  dsrKeepsBuyerTaxIdentity: true,
  legalGraceDays: 30,
  shareLinkDays: 7,
  eInvoicing: { mode: "sandbox", productionTenantIds: [] },
  bankMatchThreshold: 90,
};

export type ComplianceSettingsView = ComplianceSettings & {
  updatedAt: string | null;
  updatedById: string | null;
  /** Hard delete as the job sees it (the setting, or the server's TENANT_HARD_DELETE override). */
  hardDeleteActive: boolean;
  /** TENANT_HARD_DELETE on this server: "on", "off" or null (not set). */
  hardDeleteEnv: "on" | "off" | null;
};
