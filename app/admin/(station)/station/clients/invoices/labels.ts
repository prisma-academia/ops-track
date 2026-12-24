export const INVOICE_STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft", ISSUED: "Issued", UNPAID: "Issued", PART_PAID: "Part paid", OVERDUE: "Overdue", PAID: "Paid", CANCELLED: "Cancelled", WRITTEN_OFF: "Written off",
};

export const clientName = (c: { companyName: string | null; firstName: string | null; lastName: string | null }) =>
  c.companyName || [c.firstName, c.lastName].filter(Boolean).join(" ") || "Client";
