import { z } from "zod";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { actOnException } from "@/lib/exceptions/service";

const Body = z.object({
  action: z.enum(["triage", "investigate", "resolve", "verify", "reject_resolution"]),
  ownerId: z.string().min(1).nullish(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  resolutionType: z.string().trim().min(1).max(40).optional(),
  remark: z.string().trim().max(2000).optional(),
  /** EXC-001 (US-4.4): STAFF_RECEIVABLE only. */
  chargedToId: z.string().min(1).nullish(),
  chargedAmount: z.coerce.number().positive().max(1_000_000_000).nullish(),
});

/** EXC-001: move an exception through triage → investigation → resolution → verification. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    await requireCsrf(request);
    const { id } = await params;
    const actor = await requireTenantActor(PERMISSIONS.TENANT_TICKETS_WRITE.key, "STATION");
    const body = Body.parse(await request.json());
    const ticket = await actOnException({ tenantId: actor.tenantId, ticketId: id, actorId: actor.userId, ...body });
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: `exception.${body.action}`, targetType: "Ticket", targetId: id,
      after: { status: ticket.status, severity: ticket.severity, resolutionType: ticket.resolutionType, journalId: ticket.journalId, pump: ticket.pump, ...(ticket.chargedToId ? { chargedToId: ticket.chargedToId, chargedAmount: Number(ticket.chargedAmount) } : {}) },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return ok({ ticket, journalId: ticket.journalId, pump: ticket.pump });
  } catch (e) {
    return handleError(e);
  }
}
