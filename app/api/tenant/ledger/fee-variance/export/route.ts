import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { exportResponse } from "@/lib/finance/accounting-export";
import { feeVarianceReport } from "@/lib/ledger/fee-variance";
import type { BusinessDate } from "@/lib/shared/time";

/**
 * DM-009: the transporter fee variance report as CSV or XLSX, for the
 * accountant's file before the cut-over (owner only, audited). The last row
 * carries the report's fingerprint, the one a sign-off records.
 */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can review and sign off the cut-over reports." },
  query: z.object({ asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.").optional(), format: z.enum(["csv", "xlsx"]).default("csv") }),
  rateLimit: { name: "fee-variance-export", limit: 20, windowSeconds: 15 * 60 },
  handler: async ({ actor, query, meta }) => {
    const asOf = (query.asOf ?? new Date().toISOString().slice(0, 10)) as BusinessDate;
    const report = await feeVarianceReport(actor.tenantId, asOf);
    const rows = report.rows.map((r) => [
      r.date, r.transporter, r.destination, r.tripId, r.litres, r.gross, r.deductions, r.net, r.recorded, r.recordedFrom ?? "", r.paid, r.variance, r.overpaid,
    ]);
    rows.push(["Total", "", "", "", null, null, null, report.totals.net, report.totals.recorded, "", report.totals.paid, report.totals.variance, report.totals.overpaid]);
    rows.push([`Fingerprint ${report.fingerprint}`, "", "", "", null, null, null, null, null, "", null, null, null]);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "ledger.fee_variance_export", targetType: "Ledger", after: { asOf, format: query.format, rows: report.rows.length },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return exportResponse(
      { name: `Fee variance ${asOf}`, header: ["Trip date", "Transporter", "Destination", "Trip id", "Litres", "Gross fee", "Deductions", "Net fee (recomputed)", "Recorded net", "Recorded from", "Paid", "Variance", "Overpaid"], rows },
      query.format,
      `fee-variance-${asOf}`,
    );
  },
});
