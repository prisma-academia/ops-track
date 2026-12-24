import { z } from "zod";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { getTaxProfile, saveTaxProfile } from "@/lib/tax/rules";
import { EINVOICE_PROVIDERS } from "@/lib/tax/einvoice/adapter";
import { eInvoiceAvailability } from "@/lib/tax/einvoice/transports";

/** FIN-011: the workspace's TIN, VAT number, NRS identity and e-invoice switch (off by default). Q15: which transports this workspace may use. */
export const GET = defineRoute({
  auth: { kind: "tenant", anyOf: [PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key], forbiddenMessage: "You need profit report access to see tax settings." },
  handler: async ({ actor }) => {
    const [profile, availability] = await Promise.all([getTaxProfile(actor.tenantId), eInvoiceAvailability(actor.tenantId)]);
    return { profile, providers: EINVOICE_PROVIDERS, availability };
  },
});

const blankToNull = (v: unknown) => (typeof v === "string" && v.trim() === "" ? null : v);

/** Owner only: these details go on every invoice sent to NRS. */
export const PATCH = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can change tax settings." },
  body: z.object({
    tin: z.string().trim().regex(/^\d{8,14}(-\d{4})?$/, "Enter the TIN as 8 to 14 digits, optionally followed by -0001.").nullable().optional(),
    vatNumber: z.string().trim().max(40).nullable().optional(),
    eInvoiceEnabled: z.boolean().optional(),
    eInvoiceProvider: z.enum(EINVOICE_PROVIDERS).optional(),
    nrsBusinessId: z.preprocess(blankToNull, z.string().trim().uuid("Enter the NRS business ID as shown on the NRS dashboard (a UUID).").nullable().optional()),
    nrsServiceId: z.preprocess(blankToNull, z.string().trim().regex(/^[A-Za-z0-9]{8}$/, "The NRS service ID is 8 letters and digits.").transform((s) => s.toUpperCase()).nullable().optional()),
  }),
  handler: async ({ actor, body, meta }) => {
    const patch = { ...body, ...(body.vatNumber === "" ? { vatNumber: null } : {}) };
    const current = await getTaxProfile(actor.tenantId);
    const provider = patch.eInvoiceProvider ?? current.eInvoiceProvider;
    const enabled = patch.eInvoiceEnabled ?? current.eInvoiceEnabled;
    // Q15: turning e-invoicing on, or changing the transport while on, needs that transport allowed here.
    if (enabled && (patch.eInvoiceEnabled === true || patch.eInvoiceProvider !== undefined)) {
      const availability = await eInvoiceAvailability(actor.tenantId);
      const status = provider === "nrs" ? availability.nrs : availability.stub;
      if (!status.allowed) throw new DomainError(409, "einvoice_transport_unavailable", status.reason ?? "This e-invoice transport isn't available for this workspace.");
      if (provider === "nrs" && !(patch.nrsServiceId ?? current.nrsServiceId) && !process.env.NRS_EINVOICE_SERVICE_ID?.trim()) {
        throw new DomainError(400, "einvoice_nrs_identity_invalid", "Enter the NRS service ID before using live NRS e-invoicing.");
      }
      if (provider === "nrs" && !(patch.nrsBusinessId ?? current.nrsBusinessId) && !process.env.NRS_EINVOICE_BUSINESS_ID?.trim()) {
        throw new DomainError(400, "einvoice_nrs_identity_invalid", "Enter the NRS business ID before using live NRS e-invoicing.");
      }
    }
    const { before, after } = await saveTaxProfile(actor.tenantId, patch, actor.userId);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "tax.settings_update", targetType: "TenantTaxProfile", targetId: actor.tenantId,
      before, after, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { profile: after };
  },
});
