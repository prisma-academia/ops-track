import { DomainError } from "@/lib/api/domain-error";
import { env } from "@/lib/env";
import { renderDocument, type DocumentModel } from "@/lib/documents/layout";
import { billingInvoicesRepo, platformBillingInvoiceForDocument, tenantScope, type BillingInvoiceForDocument } from "@/lib/db/repositories";
import { formatNaira } from "./money";

/**
 * CON-004 (follow-up): the platform invoice (what a workspace pays OpsTrack
 * for its subscription) as a PDF, drawn with the UX-010 document layout. The
 * owner downloads it from Billing; console staff from the invoice drawer.
 * Drafts have no number yet and are refused. No QR / verification link: the
 * public verify page covers workspace documents only.
 */
const ngn = (k: bigint) => formatNaira(k).replace("₦", "NGN ");
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "-");
const words = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const KIND_LABEL: Record<string, string> = { SUBSCRIPTION: "Subscription", RENEWAL: "Renewal", PRORATION: "Plan change", MANUAL: "Manual" };

function seller() {
  const lines = [env.BILLING_SELLER_ADDRESS, env.BILLING_SELLER_TIN ? `TIN ${env.BILLING_SELLER_TIN}` : null, env.BILLING_SELLER_EMAIL].filter(Boolean) as string[];
  return { name: env.BILLING_SELLER_NAME, lines };
}

/** Pure: the document model for one platform invoice. Exported for tests. */
export function platformInvoiceModel(inv: BillingInvoiceForDocument): DocumentModel {
  if (!inv.number || inv.status === "DRAFT") throw new DomainError(409, "document_not_issued", "This invoice has not been issued yet.");
  const t = inv.tenant;
  const address = [t.addressLine1, t.addressLine2, [t.city, t.region].filter(Boolean).join(", ")].filter(Boolean) as string[];
  const due = inv.totalKobo - inv.amountPaidKobo;
  return {
    title: "Invoice",
    number: inv.number,
    issuer: seller(),
    stamp: inv.status === "PAID" ? "Paid" : inv.status === "VOID" ? "Void" : null,
    party: { label: "Bill to", name: t.name, lines: [...address, t.companyPhone, t.companyEmail].filter(Boolean) as string[] },
    details: [
      ["Issued", day(inv.issuedAt)],
      ["Due", day(inv.dueAt)],
      ...(inv.periodStart || inv.periodEnd ? [["Period", `${day(inv.periodStart)} to ${day(inv.periodEnd)}`] as [string, string]] : []),
      ["Type", KIND_LABEL[inv.kind] ?? words(inv.kind)],
      ["Status", words(inv.status)],
      ...(inv.paidAt ? [["Paid", day(inv.paidAt)] as [string, string]] : []),
      ...(inv.couponRedemption ? [["Coupon", inv.couponRedemption.coupon.code] as [string, string]] : []),
    ],
    columns: [
      { label: "Description", width: 285 },
      { label: "Qty", width: 50, align: "right" },
      { label: "Unit", width: 90, align: "right" },
      { label: "Amount", width: 90, align: "right" },
    ],
    rows: inv.lines.map((l) => [l.description, String(l.quantity), ngn(l.unitKobo), ngn(l.amountKobo)]),
    totals: [
      { label: "Subtotal", value: ngn(inv.subtotalKobo) },
      { label: "VAT", value: ngn(inv.vatKobo) },
      { label: "Total", value: ngn(inv.totalKobo), strong: true },
      { label: "Paid", value: ngn(inv.amountPaidKobo) },
      { label: "Balance due", value: ngn(due > BigInt(0) ? due : BigInt(0)), strong: true },
    ],
    notes: [
      inv.status === "VOID" ? `This invoice was voided on ${day(inv.voidedAt)} and is not payable.` : "Pay from Workspace > Billing in OpsTrack. Each payment account number is only for its invoice.",
      `Amounts in ${inv.currency}.`,
    ],
  };
}

const filename = (number: string) => `opstrack-invoice-${number.replace(/[^A-Za-z0-9._-]+/g, "-")}.pdf`;

/** The owner's own invoice (tenant context bound by the route guard). */
export async function workspaceInvoicePdf(id: string): Promise<{ pdf: Buffer; filename: string }> {
  const inv = await billingInvoicesRepo(tenantScope()).findForDocument(id);
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  const model = platformInvoiceModel(inv);
  return { pdf: await renderDocument(model, { verifyUrl: null }), filename: filename(model.number) };
}

/** Console: any workspace's invoice (platform context). */
export async function consoleInvoicePdf(id: string): Promise<{ pdf: Buffer; filename: string; tenantId: string; number: string }> {
  const inv = await platformBillingInvoiceForDocument(id);
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  const model = platformInvoiceModel(inv);
  return { pdf: await renderDocument(model, { verifyUrl: null }), filename: filename(model.number), tenantId: inv.tenantId, number: model.number };
}
