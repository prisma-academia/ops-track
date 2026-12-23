import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { DomainError } from "@/lib/api/domain-error";
import { defineRoute } from "@/lib/api/define-route";
import { feeVarianceReport, feeVarianceStatus, signFeeVariance } from "@/lib/ledger/fee-variance";
import type { BusinessDate } from "@/lib/shared/time";

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");

/** D-67: cut-over steps are the tenant owner's. */
const OWNER = { kind: "tenant", ownerOnly: true, forbiddenMessage: "Only the business owner can review and sign off the cut-over reports." } as const;

/** DM-009: every finished trip's transporter fee recomputed and compared with its record and payments, plus the sign-off status. */
export const GET = defineRoute({
  auth: OWNER,
  query: z.object({ asOf: DateStr.optional() }),
  handler: async ({ actor, query }) => {
    const asOf = (query.asOf ?? new Date().toISOString().slice(0, 10)) as BusinessDate;
    const report = await feeVarianceReport(actor.tenantId, asOf);
    return { ...report, signOff: await feeVarianceStatus(actor.tenantId, report) };
  },
});

/** DM-009: sign the report off as it stands (the fingerprint must match what was reviewed). */
export const POST = defineRoute({
  auth: OWNER,
  body: z.object({ asOf: DateStr, fingerprint: z.string().regex(/^[0-9a-f]{64}$/), note: z.string().trim().max(1000).optional() }),
  handler: async ({ actor, body, meta }) => {
    if (body.asOf > new Date().toISOString().slice(0, 10)) throw new DomainError(400, "validation_error", "The cut-over date can't be in the future.");
    const { signOff, report } = await signFeeVariance({ tenantId: actor.tenantId, asOf: body.asOf as BusinessDate, userId: actor.userId, note: body.note, fingerprint: body.fingerprint });
    await audit({ actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId, action: "ledger.fee_variance_signed", targetType: "CutoverSignOff", targetId: signOff.id, after: { asOf: body.asOf, rows: report.rows.length, variance: report.totals.variance, overpaid: report.totals.overpaid }, ip: meta.ip, userAgent: meta.userAgent });
    return ok({ signOff: { id: signOff.id, signedAt: signOff.signedAt.toISOString() }, rows: report.rows.length }, undefined, 201);
  },
});
