import { z } from "zod";

/** CON-001 / CON-014: console settings shapes and labels, safe for client components (no database). */
export const MFA_POLICIES = ["optional", "owners", "all"] as const;
export type MfaPolicy = (typeof MFA_POLICIES)[number];
export const MFA_POLICY_LABELS: Record<MfaPolicy, string> = {
  optional: "Optional: staff can turn it on themselves",
  owners: "Required for owners (super admins), optional for other staff (default)",
  all: "Required for all staff",
};

export const ConsoleSecuritySchema = z.strictObject({
  mfaPolicy: z.enum(MFA_POLICIES),
  ipAllowlist: z.array(z.string().trim().min(1).max(64)).max(50),
});
export type ConsoleSecurity = z.infer<typeof ConsoleSecuritySchema>;

export const LEGAL_DOCS = ["terms", "privacy", "dpa"] as const;
export type LegalDoc = (typeof LEGAL_DOCS)[number];
export const LEGAL_DOC_LABELS: Record<LegalDoc, string> = {
  terms: "Terms of service",
  privacy: "Privacy notice",
  dpa: "Data processing agreement",
};

export const LegalVersionInput = z.strictObject({
  document: z.enum(LEGAL_DOCS),
  version: z.string().trim().min(1).max(20),
  effectiveFrom: z.iso.date(),
  url: z.url().max(500).optional(),
  note: z.string().trim().max(200).optional(),
});
export type LegalVersion = Omit<z.infer<typeof LegalVersionInput>, "document"> & { publishedAt: string; publishedById: string };
export type LegalDocuments = Record<LegalDoc, LegalVersion[]>;

