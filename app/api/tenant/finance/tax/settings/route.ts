import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { getTaxProfile, saveTaxProfile } from "@/lib/tax/rules";
import { EINVOICE_PROVIDERS } from "@/lib/tax/einvoice/adapter";
import { eInvoiceAccess } from "@/lib/platform/settings-compliance";
import { DomainError } from "@/lib/api/domain-error";

/** FIN-011: the workspace's TIN, VAT number and NRS e-invoice switch (off by default). */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key], forbiddenMessage: "You need profit report access to see tax settings." },
  // Q15: eInvoiceAccess says what the platform allows this workspace (off, test connections only, or live).
  handler: async ({ actor }) => ({ profile: await getTaxProfile(actor.tenantId), providers: EINVOICE_PROVIDERS, eInvoiceAccess: await eInvoiceAccess(actor.tenantId) }),
});

/** Owner only: these details go on every invoice sent to NRS. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change tax settings." },
  body: z.object({
    tin: z.string().trim().regex(/^\d{8,14}(-\d{4})?$/, "Enter the TIN as 8 to 14 digits, optionally followed by -0001.").nullable().optional(),
    vatNumber: z.string().trim().max(40).nullable().optional(),
    eInvoiceEnabled: z.boolean().optional(),
    eInvoiceProvider: z.enum(EINVOICE_PROVIDERS).optional(),
  }),
  handler: async ({ actor, body, meta }) => {
    if (body.eInvoiceEnabled === true && (await eInvoiceAccess(actor.tenantId)) === "off") {
      throw new DomainError(409, "einvoice_disabled", "NRS e-invoicing is switched off on this platform for now.");
    }
    const patch = { ...body, ...(body.vatNumber === "" ? { vatNumber: null } : {}) };
    const { before, after } = await saveTaxProfile(actor.tenantId, patch, actor.userId);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "tax.settings_update", targetType: "TenantTaxProfile", targetId: actor.tenantId,
      before, after, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { profile: after };
  },
});
