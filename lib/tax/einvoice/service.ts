import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { logger } from "@/lib/logger";
import { getTaxProfile } from "@/lib/tax/rules";
import { eInvoiceAccess } from "@/lib/platform/settings-compliance";
import { EInvoiceError, MAX_AUTO_ATTEMPTS, eInvoiceTransport, payloadProblems, retryDelayMs, type EInvoicePayload } from "./adapter";

/**
 * FIN-011 (US-16.2): send an issued client invoice to NRS through the
 * e-invoice adapter and keep the IRN and QR on the submission. A failure is
 * kept with its error and a next-try time; the daily invoicing job retries
 * the queue and staff can retry from the invoice. Worker-safe.
 */
const SENDABLE = ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID"];
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

async function buildPayload(tenantId: string, invoiceId: string, tin: string, vatNumber: string | null): Promise<EInvoicePayload> {
  const [inv, tenant] = await Promise.all([
    prisma.clientInvoice.findFirst({
      where: { id: invoiceId, tenantId },
      include: { client: { select: { companyName: true, firstName: true, lastName: true, email: true, address: true, tin: true } }, lines: { orderBy: { dispensedAt: "asc" } } },
    }),
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { name: true } }),
  ]);
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  if (!SENDABLE.includes(inv.status)) throw new DomainError(409, "einvoice_not_issued", "Only issued invoices can be sent to NRS.");
  const c = inv.client;
  return {
    invoiceNumber: inv.invoiceNumber,
    issueDate: day(inv.issuedAt) ?? "",
    dueDate: day(inv.dueAt),
    currency: "NGN",
    supplier: { name: tenant?.name ?? "", tin, vatNumber },
    customer: { name: c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Client", tin: c.tin ?? null, email: c.email ?? null, address: c.address ?? null },
    lines: inv.lines.map((l) => ({
      description: l.description, itemCode: l.productType, quantity: l.liters.toString(), unitPrice: l.pricePerLiter.toString(),
      amount: l.amount.toString(), vatRate: l.vatRate.toString(), vatAmount: l.vatAmount.toString(),
    })),
    totals: { subtotal: inv.subtotal.toString(), vat: inv.vatAmount.toString(), total: inv.totalAmount.toString() },
  };
}

export type SubmitOutcome = { status: "SUBMITTED" | "FAILED" | "SKIPPED"; irn?: string | null; error?: string | null };

/**
 * Submit (or resubmit) one invoice. Skipped when the workspace has
 * e-invoicing off or the invoice already has an IRN.
 */
export async function submitEInvoice(tenantId: string, invoiceId: string, now = new Date()): Promise<SubmitOutcome> {
  const profile = await getTaxProfile(tenantId);
  if (!profile.eInvoiceEnabled) return { status: "SKIPPED", error: "E-invoicing is off for this workspace." };
  // Q15: the console mode (Settings → Compliance) decides whether anything is sent, and who may use a live provider.
  const access = await eInvoiceAccess(tenantId);
  if (access === "off") return { status: "SKIPPED", error: "NRS e-invoicing is switched off on this platform." };
  const inv = await prisma.clientInvoice.findFirst({ where: { id: invoiceId, tenantId }, select: { status: true } });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  if (!SENDABLE.includes(inv.status)) throw new DomainError(409, "einvoice_not_issued", "Only issued invoices can be sent to NRS.");
  const existing = await prisma.eInvoiceSubmission.findFirst({ where: { tenantId, invoiceId }, select: { id: true, status: true, irn: true, attempts: true } });
  if (existing?.status === "SUBMITTED") return { status: "SKIPPED", irn: existing.irn };
  const sub = existing ?? (await prisma.eInvoiceSubmission.create({ data: { tenantId, invoiceId, provider: profile.eInvoiceProvider, status: "PENDING" }, select: { id: true, status: true, irn: true, attempts: true } }));
  const attempts = sub.attempts + 1;

  const fail = async (message: string, retryable: boolean): Promise<SubmitOutcome> => {
    await prisma.eInvoiceSubmission.update({
      where: { id: sub.id },
      data: { status: "FAILED", attempts, lastError: message.slice(0, 500), provider: profile.eInvoiceProvider, nextAttemptAt: retryable && attempts < MAX_AUTO_ATTEMPTS ? new Date(now.getTime() + retryDelayMs(attempts)) : null },
    });
    return { status: "FAILED", error: message };
  };

  const transport = eInvoiceTransport(profile.eInvoiceProvider);
  if (!transport) return fail(`The e-invoice provider "${profile.eInvoiceProvider}" isn't available on this server.`, false);
  if (!transport.isTest && access !== "live") return fail("This workspace may use only test e-invoice connections until the platform allows it on the live provider.", false);
  if (!profile.tin) return fail("Enter the business TIN in Tax settings.", false);
  const payload = await buildPayload(tenantId, invoiceId, profile.tin, profile.vatNumber);
  const problems = payloadProblems(payload);
  if (problems.length) return fail(problems.join(" "), false);
  try {
    const res = await transport.submit(payload);
    await prisma.eInvoiceSubmission.update({
      where: { id: sub.id },
      data: { status: "SUBMITTED", attempts, irn: res.irn, qrData: res.qrData, submittedAt: now, lastError: null, nextAttemptAt: null, provider: transport.name },
    });
    return { status: "SUBMITTED", irn: res.irn };
  } catch (err) {
    const retryable = err instanceof EInvoiceError ? err.retryable : true;
    return fail(err instanceof Error ? err.message : "The e-invoice provider didn't answer.", retryable);
  }
}

/** After an invoice is issued: never fail the issue over e-invoicing. */
export async function submitEInvoiceQuietly(tenantId: string, invoiceId: string) {
  try {
    await submitEInvoice(tenantId, invoiceId);
  } catch (err) {
    logger.error({ err, invoiceId }, "einvoice_submit_failed");
  }
}

/** Daily job (platform context): retry failed submissions whose next try is due. */
export async function retryFailedEInvoices(now = new Date()) {
  const due = await prisma.eInvoiceSubmission.findMany({
    where: { status: { in: ["FAILED", "PENDING"] }, nextAttemptAt: { lte: now } },
    select: { tenantId: true, invoiceId: true },
    take: 500,
  });
  let submitted = 0;
  for (const d of due) {
    const out = await submitEInvoice(d.tenantId, d.invoiceId, now).catch((err) => {
      logger.error({ err, invoiceId: d.invoiceId }, "einvoice_retry_failed");
      return null;
    });
    if (out?.status === "SUBMITTED") submitted++;
  }
  return { eInvoicesRetried: due.length, eInvoicesSubmitted: submitted };
}

/** The e-invoice failure queue for a workspace (Tax page). */
export async function eInvoiceQueue(tenantId: string) {
  return prisma.eInvoiceSubmission.findMany({
    where: { tenantId, status: { in: ["FAILED", "PENDING"] } },
    select: { id: true, invoiceId: true, status: true, attempts: true, lastError: true, nextAttemptAt: true, updatedAt: true, invoice: { select: { invoiceNumber: true } } },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
}

/** One invoice's submission (invoice page, after a retry). */
export async function eInvoiceFor(tenantId: string, invoiceId: string) {
  return prisma.eInvoiceSubmission.findFirst({
    where: { tenantId, invoiceId },
    select: { status: true, provider: true, irn: true, qrData: true, lastError: true, attempts: true, submittedAt: true, nextAttemptAt: true },
  });
}
