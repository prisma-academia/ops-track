import { z } from "zod";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { zBusinessDate } from "@/lib/shared/time";
import { drawingsTotal, listOwnerDrawings, recordOwnerDrawing } from "@/lib/ledger/owner-drawings";

const OWNER_ONLY = "Only the business owner can record or see owner drawings.";

/** FIN-004 (L11): owner drawings, newest first (owner only). */
export const GET = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: OWNER_ONLY },
  query: z.object({ from: zBusinessDate().optional(), to: zBusinessDate().optional() }),
  handler: async ({ actor, query }) => {
    const drawings = await listOwnerDrawings(actor.tenantId, { from: query.from, to: query.to });
    return { drawings, total: drawingsTotal(drawings) };
  },
});

/** FIN-004 (L11): record an owner drawing; posts its own `OwnerDrawing` journal, never an expense. */
export const POST = defineRoute({
  auth: { kind: "tenant", ownerOnly: true, forbiddenMessage: OWNER_ONLY },
  status: 201,
  body: z.object({
    amount: z.number().positive().max(1_000_000_000_000),
    paidFrom: z.enum(["cash", "bank"]),
    stationId: z.string().trim().min(1).optional().nullable(),
    bankAccountId: z.string().trim().min(1).optional().nullable(),
    businessDate: zBusinessDate().optional(),
    note: z.string().trim().min(3, "Say what the drawing was for.").max(200),
  }),
  handler: async ({ actor, body, request, meta }) => {
    const journal = await recordOwnerDrawing({
      tenantId: actor.tenantId,
      actorId: actor.userId,
      amount: body.amount,
      paidFrom: body.paidFrom,
      stationId: body.stationId ?? null,
      bankAccountId: body.paidFrom === "bank" ? (body.bankAccountId ?? null) : null,
      businessDate: body.businessDate,
      note: body.note,
      key: request.headers.get("idempotency-key")?.slice(0, 120) || undefined,
    });
    await audit({
      actorType: "TENANT_USER", actorId: actor.userId, tenantId: actor.tenantId,
      action: "owner_drawing.record", targetType: "Journal", targetId: journal.id,
      after: { amount: body.amount, paidFrom: body.paidFrom, number: journal.number }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { journal: { id: journal.id, number: journal.number, businessDate: journal.businessDate.toISOString().slice(0, 10) } };
  },
});
