import { PERMISSIONS } from "@/lib/auth/permissions";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { recordStaffRepayment, StaffRepaymentInput } from "@/lib/exceptions/staff-receivables";

/**
 * R2-2 (EXC-001): record money a staff member paid back against cash
 * shortages charged to them: amount, date, CASH (posts Dr 1000 / Cr 1210 at
 * the station that took it) or PAYROLL_DEDUCTION, and a note. Lowers what the
 * person owes; refused above their balance. Day approvers and owners only,
 * like the register. Audited.
 */
export const POST = defineRoute({
  auth: {
    kind: "tenant",
    permission: PERMISSIONS.TENANT_STATION_DAY_APPROVE.key,
    module: "STATION",
    forbiddenMessage: "Staff receivables are for supervisors who approve station days, and owners.",
  },
  body: StaffRepaymentInput,
  idempotent: true,
  status: 201,
  handler: async ({ actor, body, meta }) => {
    const repayment = await recordStaffRepayment(actor, body);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      tenantId: actor.tenantId,
      action: "exception.staff_repayment_recorded",
      targetType: "TenantUser",
      targetId: repayment.user.id,
      after: { repaymentId: repayment.id, amount: repayment.amount, paidOn: repayment.paidOn, method: repayment.method, stationId: repayment.station?.id ?? null, journalId: repayment.journalId, outstanding: repayment.outstanding, note: repayment.note },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { repayment };
  },
});
