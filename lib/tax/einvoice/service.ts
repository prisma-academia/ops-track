import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import { logger } from "@/lib/logger";
import { businessDateOf } from "@/lib/shared/time";
import { getTaxProfile, type TaxProfile } from "@/lib/tax/rules";
import { EInvoiceError, MAX_AUTO_ATTEMPTS, irnInvoicePart, payloadProblems, retryDelayMs, type EInvoiceParty, type EInvoicePayload, type EInvoiceTransport } from "./adapter";
import { transportFor } from "./transports";

/**
 * FIN-011 (US-16.2, Q15): send issued client invoices to NRS through the
 * e-invoice adapter and keep the IRN and QR on the submission. Also:
 *
 * - credit notes (Q1/R2-1): a credit note raised on an invoice that has an
 *   IRN, or cancelling such an invoice, sends an NRS credit note that refers
 *   to the invoice's IRN (`EInvoiceNote`);
 * - payments: when an invoice with an IRN is paid in part or in full, NRS is
 *   told (PATCH update, PARTIAL with the amount or PAID).
 *
 * A failure is kept with its error and a next-try time; the `einvoice-sync`
 * job (and the daily invoicing job) retries the queue and staff can retry
 * from the invoice. Worker-safe.
 */
const SENDABLE = ["ISSUED", "UNPAID", "PART_PAID", "OVERDUE", "PAID"];
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const lagosTime = (d: Date) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Lagos", hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(d);
const money = (n: number) => (Math.round(n * 100) / 100).toFixed(2);
const clientName = (c: { companyName: string | null; firstName: string | null; lastName: string | null }) => c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Client";
const CLIENT_SELECT = { companyName: true, firstName: true, lastName: true, email: true, phone: true, address: true, tin: true } as const;

async function supplierParty(tenantId: string, profile: TaxProfile, tin: string): Promise<EInvoicePayload["supplier"]> {
  const t = await prisma.tenant.findFirst({ where: { id: tenantId }, select: { name: true, companyEmail: true, companyPhone: true, addressLine1: true, addressLine2: true, city: true, region: true, postalCode: true, country: true } });
  const street = [t?.addressLine1, t?.addressLine2].filter(Boolean).join(", ") || null;
  return {
    name: t?.name ?? "",
    tin,
    vatNumber: profile.vatNumber,
    email: t?.companyEmail ?? null,
    telephone: t?.companyPhone ?? null,
    description: "Petroleum products retail and distribution",
    address: { street, city: t?.city ?? null, state: t?.region ?? null, postalZone: t?.postalCode ?? null, country: countryCode(t?.country) },
  };
}

function countryCode(country: string | null | undefined): string {
  const c = (country ?? "").trim();
  if (/^[A-Za-z]{2}$/.test(c)) return c.toUpperCase();
  return "NG";
}

function customerParty(c: { companyName: string | null; firstName: string | null; lastName: string | null; email: string | null; phone: string | null; address: string | null; tin: string | null }): EInvoiceParty {
  return { name: clientName(c), tin: c.tin?.trim() || null, email: c.email ?? null, telephone: c.phone ?? null, address: c.address ? { street: c.address, city: null, state: null, postalZone: null, country: "NG" } : null };
}

const nrsIdentity = (profile: TaxProfile) => ({ businessId: profile.nrsBusinessId?.trim() || null, serviceId: profile.nrsServiceId?.trim() || null });

async function buildPayload(tenantId: string, invoiceId: string, profile: TaxProfile, tin: string): Promise<EInvoicePayload> {
  const inv = await prisma.clientInvoice.findFirst({
    where: { id: invoiceId, tenantId },
    include: { client: { select: CLIENT_SELECT }, lines: { orderBy: { dispensedAt: "asc" } } },
  });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  if (!SENDABLE.includes(inv.status)) throw new DomainError(409, "einvoice_not_issued", "Only issued invoices can be sent to NRS.");
  const issuedAt = inv.issuedAt ?? new Date();
  return {
    documentKind: "INVOICE",
    invoiceNumber: inv.invoiceNumber,
    issueDate: businessDateOf(issuedAt),
    issueTime: lagosTime(issuedAt),
    dueDate: day(inv.dueAt),
    currency: "NGN",
    supplier: await supplierParty(tenantId, profile, tin),
    customer: customerParty(inv.client),
    lines: inv.lines.map((l) => ({
      description: l.description, itemCode: l.productType, quantity: l.liters.toString(), unitPrice: l.pricePerLiter.toString(),
      amount: l.amount.toString(), vatRate: l.vatRate.toString(), vatAmount: l.vatAmount.toString(),
    })),
    totals: { subtotal: inv.subtotal.toString(), vat: inv.vatAmount.toString(), total: inv.totalAmount.toString() },
    paymentStatus: inv.status === "PAID" ? "PAID" : "PENDING",
    billingReference: null,
    note: null,
    nrs: nrsIdentity(profile),
  };
}

export type SubmitOutcome = { status: "SUBMITTED" | "FAILED" | "SKIPPED"; irn?: string | null; error?: string | null };

const errorOf = (err: unknown) => ({
  message: err instanceof Error ? err.message : "The e-invoice provider didn't answer.",
  retryable: err instanceof EInvoiceError ? err.retryable : !(err instanceof DomainError),
});

/**
 * Submit (or resubmit) one invoice. Skipped when the workspace has
 * e-invoicing off or the invoice already has an IRN.
 */
export async function submitEInvoice(tenantId: string, invoiceId: string, now = new Date()): Promise<SubmitOutcome> {
  const profile = await getTaxProfile(tenantId);
  if (!profile.eInvoiceEnabled) return { status: "SKIPPED", error: "E-invoicing is off for this workspace." };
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

  // Q15: the transport must still be allowed for this workspace (console switches can change).
  const { transport, error } = await transportFor(tenantId, profile.eInvoiceProvider);
  if (!transport) return fail(error, false);
  if (!profile.tin) return fail("Enter the business TIN in Tax settings.", false);
  const payload = await buildPayload(tenantId, invoiceId, profile, profile.tin);
  const problems = payloadProblems(payload);
  if (problems.length) return fail(problems.join(" "), false);
  try {
    const res = await transport.submit(payload);
    await prisma.eInvoiceSubmission.update({
      where: { id: sub.id },
      data: {
        status: "SUBMITTED", attempts, irn: res.irn, qrData: res.qrData, submittedAt: now, lastError: null, nextAttemptAt: null, provider: transport.name, live: res.live,
        paymentStatus: payload.paymentStatus, paymentAmount: null, paymentSyncedAt: now, paymentSyncError: null,
      },
    });
    return { status: "SUBMITTED", irn: res.irn };
  } catch (err) {
    const e = errorOf(err);
    return fail(e.message, e.retryable);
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

// ── Credit notes (Q1 / R2-1) ────────────────────────────────────────────────

/** Most of the invoice's value is in this item (the credit note line is classified the same way). */
async function mainItemOf(tenantId: string, invoiceId: string): Promise<string> {
  const rows = await prisma.clientInvoiceLine.groupBy({ by: ["productType"], where: { tenantId, invoiceId }, _sum: { amount: true } });
  rows.sort((a, b) => Number(b._sum.amount ?? 0) - Number(a._sum.amount ?? 0));
  return rows[0]?.productType ?? "SERVICES";
}

/**
 * Q1/R2-1: a credit note was raised on an invoice. When the invoice went to
 * NRS (or is waiting to), queue an NRS credit note for it and try to send it.
 */
export async function queueCreditNoteEInvoice(tenantId: string, adjustmentId: string, now = new Date()) {
  const adj = await prisma.clientInvoiceAdjustment.findFirst({ where: { id: adjustmentId, tenantId }, select: { id: true, kind: true, number: true, amount: true, vatAmount: true, invoiceId: true } });
  if (!adj || adj.kind !== "CREDIT_NOTE") return null;
  const parent = await prisma.eInvoiceSubmission.findFirst({ where: { tenantId, invoiceId: adj.invoiceId }, select: { provider: true } });
  if (!parent) return null;
  const note = await prisma.eInvoiceNote.upsert({
    where: { tenantId_sourceKey: { tenantId, sourceKey: `adj:${adj.id}` } },
    create: {
      tenantId, invoiceId: adj.invoiceId, adjustmentId: adj.id, kind: "CREDIT_NOTE", sourceKey: `adj:${adj.id}`, noteNumber: irnInvoicePart(adj.number ?? `CN${adj.id.slice(0, 8)}`),
      amount: adj.amount, vatAmount: adj.vatAmount, provider: parent.provider, status: "PENDING", nextAttemptAt: now,
    },
    update: {},
    select: { id: true },
  });
  return submitEInvoiceNote(tenantId, note.id, now);
}

/**
 * The invoice was cancelled after issue. If NRS gave it an IRN, a full credit
 * note reverses it (NRS has no cancel call); if it never got one, the waiting
 * submission is closed so it is not sent.
 */
export async function queueCancellationEInvoice(tenantId: string, invoiceId: string, now = new Date()) {
  const [sub, inv] = await Promise.all([
    prisma.eInvoiceSubmission.findFirst({ where: { tenantId, invoiceId }, select: { id: true, status: true, provider: true } }),
    prisma.clientInvoice.findFirst({ where: { id: invoiceId, tenantId }, select: { invoiceNumber: true, totalAmount: true, vatAmount: true } }),
  ]);
  if (!sub || !inv) return null;
  if (sub.status !== "SUBMITTED") {
    await prisma.eInvoiceSubmission.update({ where: { id: sub.id }, data: { status: "FAILED", nextAttemptAt: null, lastError: "Invoice cancelled before NRS accepted it; nothing to reverse." } });
    return null;
  }
  const note = await prisma.eInvoiceNote.upsert({
    where: { tenantId_sourceKey: { tenantId, sourceKey: `cancel:${invoiceId}` } },
    create: {
      tenantId, invoiceId, kind: "CANCELLATION", sourceKey: `cancel:${invoiceId}`, noteNumber: `${irnInvoicePart(inv.invoiceNumber)}CN`,
      amount: inv.totalAmount, vatAmount: inv.vatAmount, provider: sub.provider, status: "PENDING", nextAttemptAt: now,
    },
    update: {},
    select: { id: true },
  });
  return submitEInvoiceNote(tenantId, note.id, now);
}

/** Send one NRS credit note. It waits (retryable) while its invoice has no IRN yet. */
export async function submitEInvoiceNote(tenantId: string, noteId: string, now = new Date()): Promise<SubmitOutcome> {
  const note = await prisma.eInvoiceNote.findFirst({
    where: { id: noteId, tenantId },
    select: { id: true, invoiceId: true, kind: true, noteNumber: true, amount: true, vatAmount: true, provider: true, status: true, irn: true, attempts: true, adjustmentId: true, createdAt: true },
  });
  if (!note) throw new DomainError(404, "not_found", "Credit note not found.");
  if (note.status === "SUBMITTED") return { status: "SKIPPED", irn: note.irn };
  const attempts = note.attempts + 1;
  const fail = async (message: string, retryable: boolean): Promise<SubmitOutcome> => {
    await prisma.eInvoiceNote.update({
      where: { id: note.id },
      data: { status: "FAILED", attempts, lastError: message.slice(0, 500), nextAttemptAt: retryable && attempts < MAX_AUTO_ATTEMPTS ? new Date(now.getTime() + retryDelayMs(attempts)) : null },
    });
    return { status: "FAILED", error: message };
  };

  const [profile, parent, inv] = await Promise.all([
    getTaxProfile(tenantId),
    prisma.eInvoiceSubmission.findFirst({ where: { tenantId, invoiceId: note.invoiceId }, select: { status: true, irn: true } }),
    prisma.clientInvoice.findFirst({ where: { id: note.invoiceId, tenantId }, select: { invoiceNumber: true, issuedAt: true, client: { select: CLIENT_SELECT } } }),
  ]);
  if (!inv) return fail("The invoice is gone.", false);
  if (parent?.status !== "SUBMITTED" || !parent.irn) return fail("Waiting for the invoice to get its IRN from NRS first.", true);
  const { transport, error } = await transportFor(tenantId, note.provider);
  if (!transport) return fail(error, false);
  if (!profile.tin) return fail("Enter the business TIN in Tax settings.", false);

  const amount = Number(note.amount);
  const vat = Number(note.vatAmount);
  const net = amount - vat;
  const rate = vat > 0 && net > 0 ? Math.round((vat / net) * 10000) / 100 : 0;
  const reason = note.adjustmentId ? (await prisma.clientInvoiceAdjustment.findFirst({ where: { id: note.adjustmentId, tenantId }, select: { reason: true, number: true } })) : null;
  const label = note.kind === "CANCELLATION" ? `Cancellation of ${inv.invoiceNumber}` : `Credit note ${reason?.number ?? note.noteNumber} against ${inv.invoiceNumber}`;
  const payload: EInvoicePayload = {
    documentKind: "CREDIT_NOTE",
    invoiceNumber: note.noteNumber,
    // The note's own date, so a retry on a later day keeps the same IRN (and finds it if the first try went through).
    issueDate: businessDateOf(note.createdAt),
    issueTime: lagosTime(note.createdAt),
    dueDate: null,
    currency: "NGN",
    supplier: await supplierParty(tenantId, profile, profile.tin),
    customer: customerParty(inv.client),
    lines: [{ description: reason?.reason ? `${label}: ${reason.reason}` : label, itemCode: await mainItemOf(tenantId, note.invoiceId), quantity: "1", unitPrice: money(net), amount: money(net), vatRate: String(rate), vatAmount: money(vat) }],
    totals: { subtotal: money(net), vat: money(vat), total: money(amount) },
    paymentStatus: "PENDING",
    billingReference: { irn: parent.irn, issueDate: businessDateOf(inv.issuedAt ?? now) },
    note: label,
    nrs: nrsIdentity(profile),
  };
  const problems = payloadProblems(payload);
  if (problems.length) return fail(problems.join(" "), false);
  try {
    const res = await transport.submit(payload);
    await prisma.eInvoiceNote.update({ where: { id: note.id }, data: { status: "SUBMITTED", attempts, irn: res.irn, qrData: res.qrData, live: res.live, submittedAt: now, lastError: null, nextAttemptAt: null, provider: transport.name } });
    await audit({ actorType: "SYSTEM", actorId: null, tenantId, action: "client_invoice.einvoice_credit_note", targetType: "ClientInvoice", targetId: note.invoiceId, after: { noteId: note.id, kind: note.kind, irn: res.irn, live: res.live } }).catch(() => undefined);
    return { status: "SUBMITTED", irn: res.irn };
  } catch (err) {
    const e = errorOf(err);
    return fail(e.message, e.retryable);
  }
}

/** Never fail a credit note or a cancellation over e-invoicing. */
export async function queueCreditNoteEInvoiceQuietly(tenantId: string, adjustmentId: string | null | undefined) {
  if (!adjustmentId) return;
  try {
    await queueCreditNoteEInvoice(tenantId, adjustmentId);
  } catch (err) {
    logger.error({ err, adjustmentId }, "einvoice_credit_note_failed");
  }
}

export async function queueCancellationEInvoiceQuietly(tenantId: string, invoiceId: string) {
  try {
    await queueCancellationEInvoice(tenantId, invoiceId);
  } catch (err) {
    logger.error({ err, invoiceId }, "einvoice_cancellation_failed");
  }
}

// ── Payment status ──────────────────────────────────────────────────────────

/** What NRS should show for an invoice: PAID when settled, PARTIAL once money came in, else nothing to send. Pure. */
export function desiredPaymentStatus(inv: { status: string; amountPaid: string; creditedAmount: string }): { status: "PAID" | "PARTIAL"; paid: number } | null {
  const paid = Math.round((Number(inv.amountPaid) - Number(inv.creditedAmount)) * 100) / 100;
  if (inv.status === "PAID") return { status: "PAID", paid };
  if (paid > 0 && ["PART_PAID", "OVERDUE", "ISSUED", "UNPAID"].includes(inv.status)) return { status: "PARTIAL", paid };
  return null;
}

export type PaymentSyncOutcome = { status: "SYNCED" | "SKIPPED" | "FAILED"; paymentStatus?: string | null; error?: string | null };

/** Tell NRS what has been paid on an invoice with an IRN since the last report (PARTIAL with the new amount, or PAID). */
export async function syncEInvoicePayment(tenantId: string, invoiceId: string, now = new Date()): Promise<PaymentSyncOutcome> {
  const [sub, inv] = await Promise.all([
    prisma.eInvoiceSubmission.findFirst({ where: { tenantId, invoiceId }, select: { id: true, status: true, irn: true, provider: true, paymentStatus: true, paymentAmount: true } }),
    prisma.clientInvoice.findFirst({ where: { id: invoiceId, tenantId }, select: { status: true, amountPaid: true, creditedAmount: true, paymentRef: true } }),
  ]);
  if (!sub || sub.status !== "SUBMITTED" || !sub.irn || !inv) return { status: "SKIPPED", error: "The invoice has no IRN yet." };
  const want = desiredPaymentStatus({ status: inv.status, amountPaid: inv.amountPaid.toString(), creditedAmount: inv.creditedAmount.toString() });
  if (!want) return { status: "SKIPPED", paymentStatus: sub.paymentStatus };
  if (sub.paymentStatus === "PAID") return { status: "SKIPPED", paymentStatus: "PAID" };
  const reported = Number(sub.paymentAmount ?? 0);
  const delta = Math.round((want.paid - reported) * 100) / 100;
  if (want.status === "PARTIAL" && delta <= 0) return { status: "SKIPPED", paymentStatus: sub.paymentStatus };

  const t = await transportFor(tenantId, sub.provider);
  const transport: EInvoiceTransport | null = t.transport;
  try {
    if (!transport) throw new EInvoiceError(t.error ?? "The e-invoice transport isn't available.", false);
    await transport.updatePayment(sub.irn, { status: want.status, amount: delta > 0 ? money(delta) : null, reference: inv.paymentRef ?? null });
    await prisma.eInvoiceSubmission.update({ where: { id: sub.id }, data: { paymentStatus: want.status, paymentAmount: money(Math.max(want.paid, reported)), paymentSyncedAt: now, paymentSyncError: null } });
    await audit({ actorType: "SYSTEM", actorId: null, tenantId, action: "client_invoice.einvoice_payment", targetType: "ClientInvoice", targetId: invoiceId, before: { paymentStatus: sub.paymentStatus }, after: { paymentStatus: want.status, amount: delta > 0 ? money(delta) : null } }).catch(() => undefined);
    return { status: "SYNCED", paymentStatus: want.status };
  } catch (err) {
    const message = errorOf(err).message.slice(0, 500);
    await prisma.eInvoiceSubmission.update({ where: { id: sub.id }, data: { paymentSyncError: message } });
    return { status: "FAILED", error: message };
  }
}

// ── Jobs ────────────────────────────────────────────────────────────────────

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

/**
 * `einvoice-sync` job (platform context, every 30 minutes): due invoice
 * retries, due credit notes, and payment updates for invoices with an IRN
 * that were paid since the last report.
 */
export async function syncEInvoices(now = new Date()) {
  const retried = await retryFailedEInvoices(now);
  const notes = await prisma.eInvoiceNote.findMany({ where: { status: { in: ["FAILED", "PENDING"] }, nextAttemptAt: { lte: now } }, select: { tenantId: true, id: true }, take: 500 });
  let notesSubmitted = 0;
  for (const n of notes) {
    const out = await submitEInvoiceNote(n.tenantId, n.id, now).catch((err) => {
      logger.error({ err, noteId: n.id }, "einvoice_note_retry_failed");
      return null;
    });
    if (out?.status === "SUBMITTED") notesSubmitted++;
  }
  const unpaid = await prisma.eInvoiceSubmission.findMany({
    where: { status: "SUBMITTED", OR: [{ paymentStatus: null }, { paymentStatus: { not: "PAID" } }], invoice: { status: { in: ["PART_PAID", "PAID", "OVERDUE"] }, amountPaid: { gt: 0 } } },
    select: { tenantId: true, invoiceId: true },
    take: 500,
  });
  let paymentsSynced = 0;
  for (const u of unpaid) {
    const out = await syncEInvoicePayment(u.tenantId, u.invoiceId, now).catch((err) => {
      logger.error({ err, invoiceId: u.invoiceId }, "einvoice_payment_sync_failed");
      return null;
    });
    if (out?.status === "SYNCED") paymentsSynced++;
  }
  return { ...retried, eInvoiceNotesRetried: notes.length, eInvoiceNotesSubmitted: notesSubmitted, eInvoicePaymentsChecked: unpaid.length, eInvoicePaymentsSynced: paymentsSynced };
}

// ── Reads ───────────────────────────────────────────────────────────────────

export type EInvoiceQueueItem = { id: string; kind: "invoice" | "credit_note"; invoiceId: string; number: string; status: string; attempts: number; lastError: string | null; nextAttemptAt: Date | null; updatedAt: Date };

/** The e-invoice failure queue for a workspace (Tax page): invoices and credit notes not yet accepted. */
export async function eInvoiceQueue(tenantId: string): Promise<EInvoiceQueueItem[]> {
  const [subs, notes] = await Promise.all([
    prisma.eInvoiceSubmission.findMany({
      where: { tenantId, status: { in: ["FAILED", "PENDING"] }, invoice: { status: { not: "CANCELLED" } } },
      select: { id: true, invoiceId: true, status: true, attempts: true, lastError: true, nextAttemptAt: true, updatedAt: true, invoice: { select: { invoiceNumber: true } } },
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
    prisma.eInvoiceNote.findMany({
      where: { tenantId, status: { in: ["FAILED", "PENDING"] } },
      select: { id: true, invoiceId: true, noteNumber: true, status: true, attempts: true, lastError: true, nextAttemptAt: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 200,
    }),
  ]);
  return [
    ...subs.map((s) => ({ id: s.id, kind: "invoice" as const, invoiceId: s.invoiceId, number: s.invoice.invoiceNumber, status: s.status, attempts: s.attempts, lastError: s.lastError, nextAttemptAt: s.nextAttemptAt, updatedAt: s.updatedAt })),
    ...notes.map((n) => ({ id: n.id, kind: "credit_note" as const, invoiceId: n.invoiceId, number: n.noteNumber, status: n.status, attempts: n.attempts, lastError: n.lastError, nextAttemptAt: n.nextAttemptAt, updatedAt: n.updatedAt })),
  ].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
}

/** One invoice's submission (invoice page, after a retry). */
export async function eInvoiceFor(tenantId: string, invoiceId: string) {
  return prisma.eInvoiceSubmission.findFirst({
    where: { tenantId, invoiceId },
    select: { status: true, provider: true, irn: true, qrData: true, lastError: true, attempts: true, submittedAt: true, nextAttemptAt: true, live: true, paymentStatus: true, paymentAmount: true, paymentSyncedAt: true, paymentSyncError: true },
  });
}

/** NRS credit notes for an invoice (invoice page). */
export async function eInvoiceNotesFor(tenantId: string, invoiceId: string) {
  return prisma.eInvoiceNote.findMany({
    where: { tenantId, invoiceId },
    select: { id: true, kind: true, noteNumber: true, amount: true, status: true, irn: true, qrData: true, live: true, provider: true, attempts: true, lastError: true, nextAttemptAt: true, submittedAt: true },
    orderBy: { createdAt: "asc" },
  });
}

/** The signed invoice as NRS holds it (live transport only), decrypted. */
export async function fetchSignedEInvoice(tenantId: string, invoiceId: string): Promise<Record<string, unknown> | null> {
  const sub = await prisma.eInvoiceSubmission.findFirst({ where: { tenantId, invoiceId }, select: { status: true, irn: true, provider: true } });
  if (!sub || sub.status !== "SUBMITTED" || !sub.irn) throw new DomainError(409, "einvoice_not_submitted", "This invoice has no IRN yet.");
  const { transport, error } = await transportFor(tenantId, sub.provider);
  if (!transport) throw new DomainError(409, "einvoice_transport_unavailable", error);
  try {
    return await transport.fetchSigned(sub.irn);
  } catch (err) {
    throw new DomainError(502, "einvoice_provider_error", errorOf(err).message);
  }
}
