import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";
import type { DocumentModel } from "./layout";
import { getTaxProfile } from "@/lib/tax/rules";
import { eInvoiceFor } from "@/lib/tax/einvoice/service";
import type { DocumentKind, DocumentRef } from "./tokens";

/**
 * UX-010: what each server document says. Each source loads its record for
 * the tenant bound to the request (the Prisma guard applies) and returns the
 * layout model, a fingerprint of the facts that must not change after
 * printing (number, amounts, litres, dates — not the payment status), and the
 * few facts the public verification page may show.
 */
export type VerifyFacts = { title: string; number: string; date: string; amount: string | null; status: string | null; party: string | null };
export type LoadedDocument = { model: DocumentModel; fingerprint: string; facts: VerifyFacts; filename: string };

const money = (v: unknown) => `NGN ${Number(v ?? 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const litres = (v: unknown) => `${Number(v ?? 0).toLocaleString("en-NG", { maximumFractionDigits: 2 })} L`;
const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : "-");
const words = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
const fp = (...parts: unknown[]) => createHash("sha256").update(parts.map((p) => (p instanceof Date ? p.toISOString() : String(p ?? ""))).join("|")).digest("hex").slice(0, 12);
const clientName = (c: { companyName: string | null; firstName: string | null; lastName: string | null; email: string }) => c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || c.email;
const safeFile = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/-+/g, "-").slice(0, 80);

async function issuer(tenantId: string) {
  const t = await prisma.tenant.findUnique({
    where: { id: tenantId },
    select: { name: true, companyEmail: true, companyPhone: true, addressLine1: true, addressLine2: true, city: true, region: true },
  });
  if (!t) throw new DomainError(404, "not_found", "Workspace not found.");
  const address = [t.addressLine1, t.addressLine2, [t.city, t.region].filter(Boolean).join(", ")].filter(Boolean) as string[];
  return { name: t.name, lines: [...address, [t.companyPhone, t.companyEmail].filter(Boolean).join(" · ")].filter(Boolean) };
}

async function invoice(ref: DocumentRef): Promise<LoadedDocument> {
  const inv = await prisma.clientInvoice.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId },
    include: {
      client: { select: { companyName: true, firstName: true, lastName: true, email: true, address: true, phone: true, tin: true } },
      lines: { orderBy: { dispensedAt: "asc" } },
      adjustments: { where: { kind: "CREDIT_NOTE" }, orderBy: { createdAt: "asc" }, select: { number: true, amount: true, createdAt: true } },
    },
  });
  if (!inv) throw new DomainError(404, "not_found", "Invoice not found.");
  if (inv.status === "DRAFT") throw new DomainError(409, "document_not_issued", "Issue the invoice before printing or sharing it.");
  const party = clientName(inv.client);
  const balance = inv.status === "WRITTEN_OFF" ? 0 : Math.max(0, Number(inv.totalAmount) - Number(inv.amountPaid));
  // R2-1: amountPaid counts payments and credit notes; print them apart.
  const credited = Number(inv.creditedAmount);
  const paidOnly = Number(inv.amountPaid) - credited;
  // FIN-011: the business TIN and the NRS IRN when there is one.
  const [taxProfile, eInvoice] = await Promise.all([getTaxProfile(ref.tenantId), eInvoiceFor(ref.tenantId, inv.id)]);
  const irn = eInvoice?.status === "SUBMITTED" ? eInvoice.irn : null;
  return {
    filename: safeFile(`invoice-${inv.invoiceNumber}.pdf`),
    fingerprint: fp("invoice", inv.invoiceNumber, inv.totalAmount, inv.vatAmount, inv.issuedAt, inv.lines.length),
    facts: { title: "Invoice", number: inv.invoiceNumber, date: day(inv.issuedAt), amount: money(inv.totalAmount), status: words(inv.status), party },
    model: {
      title: "Invoice",
      number: inv.invoiceNumber,
      issuer: await issuer(ref.tenantId),
      stamp: inv.status === "PAID" ? "Paid" : inv.status === "WRITTEN_OFF" ? "Written off" : inv.status === "CANCELLED" ? "Cancelled" : null,
      party: { label: "Bill to", name: party, lines: [inv.client.address, inv.client.phone, inv.client.email, inv.client.tin ? `TIN ${inv.client.tin}` : null].filter(Boolean) as string[] },
      details: [
        ["Issued", day(inv.issuedAt)],
        ["Due", day(inv.dueAt)],
        ["Period", `${day(inv.periodStart)} to ${day(inv.periodEnd)}`],
        ["Status", words(inv.status)],
        ...(taxProfile.tin ? [["Our TIN", taxProfile.tin] as [string, string]] : []),
        ...(irn ? [["NRS IRN", irn] as [string, string]] : []),
      ],
      columns: [
        { label: "Date", width: 70 },
        { label: "Description", width: 210 },
        { label: "Litres", width: 70, align: "right" },
        { label: "Price / L", width: 75, align: "right" },
        { label: "Amount", width: 90, align: "right" },
      ],
      rows: inv.lines.map((l) => [day(l.dispensedAt), l.description, litres(l.liters), money(l.pricePerLiter), money(l.amount)]),
      totals: [
        { label: "Subtotal", value: money(inv.subtotal) },
        { label: "VAT", value: money(inv.vatAmount) },
        { label: "Total", value: money(inv.totalAmount), strong: true },
        { label: "Paid", value: money(paidOnly) },
        ...(credited > 0 ? [{ label: "Credit notes", value: money(credited) }] : []),
        ...(Number(inv.writtenOffAmount) > 0 ? [{ label: "Written off", value: money(inv.writtenOffAmount) }] : []),
        { label: "Balance due", value: money(balance), strong: true },
      ],
      notes: [
        "Pay by bank transfer quoting the invoice number. Fuel is zero-rated for VAT unless shown otherwise.",
        ...(inv.adjustments.length ? [`Credit notes on this invoice: ${inv.adjustments.map((a) => `${a.number} (${money(a.amount)}, ${day(a.createdAt)})`).join("; ")}.`] : []),
      ],
    },
  };
}

async function receipt(ref: DocumentRef): Promise<LoadedDocument> {
  const o = await prisma.clientFuelOrder.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId },
    include: {
      client: { select: { companyName: true, firstName: true, lastName: true, email: true, phone: true } },
      vehicle: { select: { plateNumber: true } },
      driver: { select: { fullName: true } },
      station: { select: { name: true, location: true } },
      manager: { select: { firstName: true, lastName: true } },
    },
  });
  if (!o) throw new DomainError(404, "not_found", "Receipt not found.");
  if (o.status !== "DISPENSED" && o.status !== "VOIDED") throw new DomainError(409, "document_not_issued", "A receipt exists only once the fuel is dispensed.");
  const number = `RCPT-${o.id.slice(-8).toUpperCase()}`;
  const party = clientName(o.client);
  const when = o.dispensedAt ?? o.createdAt;
  return {
    filename: safeFile(`receipt-${number}.pdf`),
    fingerprint: fp("receipt", o.id, o.liters, o.pricePerLiter, o.totalAmount, when),
    facts: { title: "Fuel receipt", number, date: day(when), amount: money(o.totalAmount), status: words(o.status), party },
    model: {
      title: "Receipt",
      number,
      issuer: await issuer(ref.tenantId),
      stamp: o.status === "VOIDED" ? "Voided" : null,
      party: { label: "Client", name: party, lines: [o.client.phone, o.client.email].filter(Boolean) as string[] },
      details: [
        ["Date", `${when.toISOString().slice(0, 16).replace("T", " ")} UTC`],
        ["Station", o.station.name],
        ["Vehicle", o.vehicle.plateNumber],
        ["Driver", o.driver.fullName],
        ["Attendant", [o.manager.firstName, o.manager.lastName].filter(Boolean).join(" ") || "-"],
        ...(o.odometerReading ? ([["Odometer", Number(o.odometerReading).toLocaleString("en-NG")]] as [string, string][]) : []),
      ],
      columns: [
        { label: "Product", width: 160 },
        { label: "Litres", width: 100, align: "right" },
        { label: "Price / L", width: 100, align: "right" },
        { label: "Amount", width: 120, align: "right" },
      ],
      rows: [[o.productType, litres(o.liters), money(o.pricePerLiter), money(o.totalAmount)]],
      totals: [{ label: "Total", value: money(o.totalAmount), strong: true }],
      notes: o.status === "VOIDED" ? [`Voided${o.voidReason ? `: ${o.voidReason}` : ""}. The amount was returned to the account.`] : [],
    },
  };
}

async function waybill(ref: DocumentRef): Promise<LoadedDocument> {
  const w = await prisma.waybill.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId },
    include: { allocations: { include: { station: { select: { name: true } } } } },
  });
  if (!w) throw new DomainError(404, "not_found", "Waybill not found.");
  const received = w.allocations.reduce((a, x) => a + Number(x.litersReceived ?? 0), 0);
  const anyReceived = w.allocations.some((x) => x.litersReceived !== null);
  return {
    filename: safeFile(`waybill-${w.number}.pdf`),
    fingerprint: fp("waybill", w.number, w.productType, w.litersLoaded, w.truckPlate, w.dispatchedAt),
    facts: { title: "Waybill", number: w.number, date: day(w.dispatchedAt), amount: litres(w.litersLoaded), status: anyReceived ? "Received" : "In transit", party: w.truckPlate },
    model: {
      title: "Waybill",
      number: w.number,
      issuer: await issuer(ref.tenantId),
      party: { label: "Carrier", name: w.transportCompany || w.truckPlate, lines: [`Truck ${w.truckPlate}`, `Driver ${w.driverName}`, w.driverPhone].filter(Boolean) as string[] },
      details: [
        ["Dispatched", day(w.dispatchedAt)],
        ["Delivered", day(w.deliveryDatetime)],
        ["Product", w.productType],
        ["Loaded", litres(w.litersLoaded)],
        ["Supplier", w.supplier || "-"],
        ["Depot", w.depot || "-"],
      ],
      columns: [
        { label: "Station", width: 200 },
        { label: "To discharge", width: 110, align: "right" },
        { label: "Received", width: 110, align: "right" },
        { label: "Difference", width: 100, align: "right" },
      ],
      rows: w.allocations.map((a) => [
        a.station.name,
        litres(a.litersToDispense),
        a.litersReceived === null ? "-" : litres(a.litersReceived),
        a.litersReceived === null ? "-" : litres(Number(a.litersReceived) - Number(a.litersToDispense)),
      ]),
      totals: [
        { label: "Loaded", value: litres(w.litersLoaded) },
        { label: "Received", value: anyReceived ? litres(received) : "-", strong: true },
      ],
      notes: ["Receiving station: sign and stamp on arrival after checking seals, plate and driver."],
    },
  };
}

async function statement(ref: DocumentRef): Promise<LoadedDocument> {
  if (!ref.from || !ref.to) throw new DomainError(400, "validation_error", "A statement needs a period (from and to).");
  const c = await prisma.client.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId },
    select: { id: true, companyName: true, firstName: true, lastName: true, email: true, phone: true, address: true, billingModel: true, depositBalance: true, outstandingDebt: true },
  });
  if (!c) throw new DomainError(404, "not_found", "Client not found.");
  const start = new Date(`${ref.from}T00:00:00Z`);
  const end = new Date(`${ref.to}T00:00:00Z`);
  end.setUTCDate(end.getUTCDate() + 1);
  const [before, lines, invoices, credits] = await Promise.all([
    prisma.clientWalletLedger.findFirst({ where: { tenantId: ref.tenantId, clientId: c.id, createdAt: { lt: start } }, orderBy: { createdAt: "desc" }, select: { balanceAfter: true } }),
    prisma.clientWalletLedger.findMany({ where: { tenantId: ref.tenantId, clientId: c.id, createdAt: { gte: start, lt: end } }, orderBy: { createdAt: "asc" }, take: 2000 }),
    prisma.clientInvoice.findMany({
      where: { tenantId: ref.tenantId, clientId: c.id, status: { not: "DRAFT" }, issuedAt: { gte: start, lt: end } },
      orderBy: { issuedAt: "asc" },
      select: { invoiceNumber: true, issuedAt: true, totalAmount: true, vatAmount: true, amountPaid: true, creditedAmount: true, status: true },
    }),
    // R2-1 / FIN-011: credit notes raised in the period, with the VAT they took off.
    prisma.clientInvoiceAdjustment.findMany({
      where: { tenantId: ref.tenantId, clientId: c.id, kind: "CREDIT_NOTE", createdAt: { gte: start, lt: end } },
      select: { amount: true, vatAmount: true, vatReversed: true },
    }),
  ]);
  const opening = before ? Number(before.balanceAfter) : lines.length ? Number(lines[0].balanceBefore) : Number(c.depositBalance);
  const closing = lines.length ? Number(lines[lines.length - 1].balanceAfter) : opening;
  type Row = { at: Date; cells: string[] };
  const rows: Row[] = [
    ...lines.map((l) => ({ at: l.createdAt, cells: [day(l.createdAt), words(l.type), l.reference ?? "", l.description ?? "", money(l.amount), money(l.balanceAfter)] })),
    ...invoices.map((i) => ({ at: i.issuedAt!, cells: [day(i.issuedAt), "Invoice issued", i.invoiceNumber, `${words(i.status)}, paid ${money(Number(i.amountPaid) - Number(i.creditedAmount))}${Number(i.creditedAmount) > 0 ? `, credited ${money(i.creditedAmount)}` : ""}`, money(i.totalAmount), "-"] })),
  ].sort((a, b) => a.at.getTime() - b.at.getTime());
  const number = `STMT-${ref.from.replace(/-/g, "")}-${ref.to.replace(/-/g, "")}`;
  const party = clientName(c);
  const invoiced = invoices.reduce((a, i) => a + Number(i.totalAmount), 0);
  const vatInvoiced = invoices.reduce((a, i) => a + Number(i.vatAmount), 0);
  const creditedTotal = credits.reduce((a, x) => a + Number(x.amount), 0);
  const vatCredited = credits.reduce((a, x) => a + (x.vatReversed ? Number(x.vatAmount) : 0), 0);
  return {
    filename: safeFile(`statement-${party}-${ref.from}-${ref.to}.pdf`),
    fingerprint: fp("statement", c.id, ref.from, ref.to, opening, closing, lines.length, invoiced),
    facts: { title: "Account statement", number, date: `${ref.from} to ${ref.to}`, amount: money(closing), status: null, party },
    model: {
      title: "Statement",
      number,
      issuer: await issuer(ref.tenantId),
      party: { label: "Account", name: party, lines: [c.address, c.phone, c.email, `${words(c.billingModel)} account`].filter(Boolean) as string[] },
      details: [
        ["Period", `${ref.from} to ${ref.to}`],
        ["Opening wallet", money(opening)],
        ["Closing wallet", money(closing)],
        ["Owed today", money(c.outstandingDebt)],
      ],
      columns: [
        { label: "Date", width: 62 },
        { label: "Type", width: 85 },
        { label: "Reference", width: 85 },
        { label: "Description", width: 140 },
        { label: "Amount", width: 82, align: "right" },
        { label: "Wallet", width: 82, align: "right" },
      ],
      rows: rows.map((r) => r.cells),
      totals: [
        { label: "Opening wallet", value: money(opening) },
        { label: "Invoiced in period", value: money(invoiced) },
        { label: "VAT on those invoices", value: money(vatInvoiced) },
        ...(creditedTotal > 0 ? [{ label: "Credit notes in period", value: money(creditedTotal) }, { label: "VAT taken off by credit notes", value: money(vatCredited) }] : []),
        { label: "Closing wallet", value: money(closing), strong: true },
      ],
      notes: ["Wallet is the prepaid balance held for the account; invoices are listed when issued. Questions: reply to the workspace contact above."],
    },
  };
}

/**
 * UX-010 sweep: the fleet delivery invoice (a drop to a customer or station
 * on a trip), replacing the old HTML print page. A drop to one of the
 * tenant's own stations (FLT-004 transfer) prints as a delivery note with no
 * prices, because it is not a sale.
 */
async function delivery(ref: DocumentRef): Promise<LoadedDocument> {
  const d = await prisma.delivery.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId },
    include: {
      customer: { select: { name: true, address: true, phone: true, email: true, contactPerson: true } },
      station: { select: { name: true, location: true } },
      organization: { select: { name: true } },
      transport: {
        select: {
          destination: true, productType: true, departedAt: true, completedAt: true, createdAt: true, oneTimeTruckPlate: true, oneTimeDriverName: true,
          truck: { select: { name: true, plateNumber: true } },
          driver: { select: { firstName: true, lastName: true, phone: true } },
          transporter: { select: { name: true } },
          order: { select: { reference: true, productType: true } },
        },
      },
    },
  });
  if (!d) throw new DomainError(404, "not_found", "Delivery not found.");
  const t = d.transport;
  const number = `DLV-${d.id.slice(-8).toUpperCase()}`;
  const when = t?.completedAt ?? t?.departedAt ?? d.createdAt;
  const product = String(t?.productType ?? t?.order?.productType ?? "-");
  const party = d.customer?.name ?? d.station?.name ?? d.organization?.name ?? "Recipient not named";
  const partyLines = d.customer
    ? ([d.customer.contactPerson, d.customer.address, d.customer.phone, d.customer.email].filter(Boolean) as string[])
    : ([d.station?.location, d.organization?.name && d.station ? d.organization.name : null].filter(Boolean) as string[]);
  const truck = t?.truck ? `${t.truck.name}${t.truck.plateNumber && t.truck.plateNumber !== t.truck.name ? ` (${t.truck.plateNumber})` : ""}` : (t?.oneTimeTruckPlate ?? "-");
  const driver = t?.driver ? [t.driver.firstName, t.driver.lastName].filter(Boolean).join(" ") : (t?.oneTimeDriverName ?? "-");
  const received = d.litersReceived === null ? null : Number(d.litersReceived);
  const returned = Number(d.litersReturned);
  const balance = Number(d.totalExpectedAmount) - Number(d.paymentReceived);
  const clientTransport = d.transportCostBorneBy === "CLIENT" && Number(d.transportCost) > 0;
  const details: [string, string][] = [
    ["Date", day(when)],
    ["Product", product],
    ["Truck", truck],
    ["Driver", driver],
    ...(t?.transporter ? ([["Transporter", t.transporter.name]] as [string, string][]) : []),
    ...(t?.order?.reference ? ([["Order", t.order.reference]] as [string, string][]) : []),
    ...(t?.destination ? ([["Destination", t.destination]] as [string, string][]) : []),
    ...(clientTransport ? ([["Transport billed to client", money(d.transportCost)]] as [string, string][]) : []),
  ];
  const base = { number, issuer: await issuer(ref.tenantId), party: { label: d.isTransfer ? "Delivered to" : "Bill to", name: party, lines: partyLines }, details };
  const fingerprint = fp("delivery", d.id, d.litersDespatched, d.litersReceived, d.amountPerLiter, d.totalExpectedAmount, d.transportCost, when);
  if (d.isTransfer) {
    return {
      filename: safeFile(`delivery-note-${number}.pdf`),
      fingerprint,
      facts: { title: "Delivery note", number, date: day(when), amount: litres(d.litersDespatched), status: received === null ? "In transit" : "Received", party },
      model: {
        ...base,
        title: "Delivery note",
        columns: [
          { label: "Product", width: 140 },
          { label: "Despatched", width: 110, align: "right" },
          { label: "Returned", width: 100, align: "right" },
          { label: "Received", width: 110, align: "right" },
        ],
        rows: [[product, litres(d.litersDespatched), litres(returned), received === null ? "-" : litres(received)]],
        totals: [{ label: "Received", value: received === null ? "-" : litres(received), strong: true }],
        notes: ["Transfer to one of our own stations at landed cost: not a sale. Receiving station: sign and stamp after checking seals, plate and driver."],
      },
    };
  }
  return {
    filename: safeFile(`delivery-invoice-${number}.pdf`),
    fingerprint,
    facts: { title: "Delivery invoice", number, date: day(when), amount: money(d.totalExpectedAmount), status: words(d.status), party },
    model: {
      ...base,
      title: "Invoice",
      stamp: d.status === "CLEARED" ? "Paid" : null,
      columns: [
        { label: "Product", width: 90 },
        { label: "Despatched", width: 85, align: "right" },
        { label: "Received", width: 85, align: "right" },
        { label: "Price / L", width: 85, align: "right" },
        { label: "Amount", width: 110, align: "right" },
      ],
      rows: [[product, litres(d.litersDespatched), received === null ? "-" : litres(received), money(d.amountPerLiter), money(d.totalExpectedAmount)]],
      totals: [
        { label: "Total", value: money(d.totalExpectedAmount), strong: true },
        { label: "Paid", value: money(d.paymentReceived) },
        { label: "Balance due", value: money(balance), strong: true },
      ],
      notes: [
        ...(returned > 0 ? [`${litres(returned)} went back on the truck and is not charged.`] : []),
        "Pay by bank transfer quoting the invoice number.",
      ],
    },
  };
}

/**
 * R2-1 (FIN-002): a credit note raised on a client invoice. It shows the
 * invoice it credits, the amount split into net and VAT (credit notes always
 * take their VAT off VAT output) and the reason. Write-offs have no document.
 */
async function creditNote(ref: DocumentRef): Promise<LoadedDocument> {
  const a = await prisma.clientInvoiceAdjustment.findFirst({
    where: { id: ref.id, tenantId: ref.tenantId, kind: "CREDIT_NOTE" },
    select: {
      id: true, number: true, amount: true, vatAmount: true, reason: true, createdAt: true,
      invoice: {
        select: {
          invoiceNumber: true, issuedAt: true, periodStart: true, periodEnd: true, totalAmount: true, vatAmount: true, amountPaid: true, status: true,
          client: { select: { companyName: true, firstName: true, lastName: true, email: true, address: true, phone: true, tin: true } },
        },
      },
    },
  });
  if (!a) throw new DomainError(404, "not_found", "Credit note not found.");
  const inv = a.invoice;
  const party = clientName(inv.client);
  const number = a.number ?? `CN-${a.id.slice(-8).toUpperCase()}`;
  const net = Number(a.amount) - Number(a.vatAmount);
  const stillOwed = inv.status === "WRITTEN_OFF" ? 0 : Math.max(0, Number(inv.totalAmount) - Number(inv.amountPaid));
  const taxProfile = await getTaxProfile(ref.tenantId);
  return {
    filename: safeFile(`credit-note-${number}.pdf`),
    fingerprint: fp("credit_note", number, a.amount, a.vatAmount, inv.invoiceNumber, a.createdAt),
    facts: { title: "Credit note", number, date: day(a.createdAt), amount: money(a.amount), status: `On invoice ${inv.invoiceNumber}`, party },
    model: {
      title: "Credit note",
      number,
      issuer: await issuer(ref.tenantId),
      party: { label: "Credit to", name: party, lines: [inv.client.address, inv.client.phone, inv.client.email, inv.client.tin ? `TIN ${inv.client.tin}` : null].filter(Boolean) as string[] },
      details: [
        ["Date", day(a.createdAt)],
        ["Invoice", inv.invoiceNumber],
        ["Invoice issued", day(inv.issuedAt)],
        ["Invoice period", `${day(inv.periodStart)} to ${day(new Date(inv.periodEnd.getTime() - 1))}`],
        ...(taxProfile.tin ? [["Our TIN", taxProfile.tin] as [string, string]] : []),
      ],
      columns: [
        { label: "Description", width: 285 },
        { label: "Net", width: 75, align: "right" },
        { label: "VAT", width: 75, align: "right" },
        { label: "Amount", width: 80, align: "right" },
      ],
      rows: [[`Credit on invoice ${inv.invoiceNumber}: ${a.reason}`.slice(0, 160), money(net), money(a.vatAmount), money(a.amount)]],
      totals: [
        { label: "Net", value: money(net) },
        { label: "VAT", value: money(a.vatAmount) },
        { label: "Credit total", value: money(a.amount), strong: true },
        { label: `Still owed on ${inv.invoiceNumber}`, value: money(stillOwed) },
      ],
      notes: [
        `This credit note lowers what you owe on invoice ${inv.invoiceNumber} by ${money(a.amount)}. Nothing needs to be paid for it.`,
        ...(Number(a.vatAmount) > 0 ? [`The VAT of ${money(a.vatAmount)} is credited too: adjust your input VAT for ${inv.invoiceNumber} by this amount.`] : []),
      ],
    },
  };
}

const SOURCES: Record<DocumentKind, (ref: DocumentRef) => Promise<LoadedDocument>> = { invoice, receipt, waybill, statement, delivery, credit_note: creditNote };

export function loadDocument(ref: DocumentRef): Promise<LoadedDocument> {
  return SOURCES[ref.kind](ref);
}
