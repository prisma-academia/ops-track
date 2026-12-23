import { z } from "zod";
import { zUploadedFile } from "@/lib/storage/file-ref";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { cashPosition, recordCash } from "@/lib/station/cash";

type Ctx = { params: Promise<{ id: string }> };

/** STN-008: cash position and the latest safe drops and lodgements. */
export async function GET(_request: Request, ctx: Ctx) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATIONS_READ.key, "STATION");
    const { id: stationId } = await ctx.params;
    const [position, movements, accounts] = await Promise.all([
      cashPosition(actor.tenantId, stationId),
      prisma.cashMovement.findMany({
        where: { tenantId: actor.tenantId, stationId },
        orderBy: { occurredAt: "desc" },
        take: 50,
        include: {
          bankAccount: { select: { bankName: true, accountName: true } },
          recordedBy: { select: { firstName: true, lastName: true, email: true } },
          decidedBy: { select: { firstName: true, lastName: true, email: true } },
        },
      }),
      prisma.bankAccount.findMany({ where: { tenantId: actor.tenantId, scope: "STATION" }, select: { id: true, bankName: true, accountName: true, accountNumber: true }, orderBy: { bankName: "asc" } }),
    ]);
    const name = (u: { firstName: string | null; lastName: string | null; email: string } | null) => (u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null);
    return ok({
      position,
      accounts: accounts.map((a) => ({ id: a.id, label: `${a.bankName} · ${a.accountName} · ****${a.accountNumber.slice(-4)}` })),
      movements: movements.map((m) => ({
        id: m.id,
        type: m.type,
        status: m.status,
        amount: Number(m.amount),
        occurredAt: m.occurredAt,
        bank: m.bankAccount ? `${m.bankAccount.bankName} · ${m.bankAccount.accountName}` : null,
        reference: m.reference,
        slipUrl: m.slipUrl,
        note: m.note,
        decisionNote: m.decisionNote,
        recordedBy: name(m.recordedBy),
        decidedBy: name(m.decidedBy),
        mine: m.recordedById === actor.userId,
      })),
    });
  } catch (e) {
    return handleError(e);
  }
}

const Body = z.object({
  type: z.enum(["SAFE_DROP", "LODGEMENT"]),
  amount: z.coerce.number().positive().max(1_000_000_000),
  occurredAt: z.coerce.date().optional().nullable(),
  bankAccountId: z.string().optional().nullable(),
  reference: z.string().trim().max(80).optional().nullable(),
  slipUrl: zUploadedFile(1000).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});

export async function POST(request: Request, ctx: Ctx) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, "STATION");
    const { id: stationId } = await ctx.params;
    const body = Body.parse(await request.json());
    const m = await recordCash(actor, stationId, body);
    const meta = requestMeta(request);
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: m.type === "LODGEMENT" ? "cash.lodgement" : "cash.safe_drop",
      tenantId: actor.tenantId,
      targetType: "CashMovement",
      targetId: m.id,
      after: { amount: m.amount, reference: m.reference, bankAccountId: m.bankAccountId } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return ok(m);
  } catch (e) {
    return handleError(e);
  }
}
