import { z } from "zod";
import { zUploadedFile } from "@/lib/storage/file-ref";
import { PERMISSIONS } from "@/lib/auth/guards";
import { audit } from "@/lib/auth/audit";
import { defineRoute } from "@/lib/api/define-route";
import { cashPosition, recordCash } from "@/lib/station/cash";
import { stationAssetsRepo, tenantScope } from "@/lib/db/repositories";

type Person = { firstName: string | null; lastName: string | null; email: string } | null;
const name = (u: Person) => (u ? [u.firstName, u.lastName].filter(Boolean).join(" ") || u.email : null);

/** STN-008: cash position and the latest safe drops and lodgements. */
export const GET = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATIONS_READ.key, module: "STATION" },
  handler: async ({ actor, params }) => {
    const stationId = params.id;
    const repo = stationAssetsRepo(tenantScope());
    const [position, movements, accounts] = await Promise.all([cashPosition(actor.tenantId, stationId), repo.cashMovements(stationId), repo.stationBankAccounts()]);
    return {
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
    };
  },
});

const Body = z.object({
  type: z.enum(["SAFE_DROP", "LODGEMENT"]),
  amount: z.coerce.number().positive().max(1_000_000_000),
  occurredAt: z.coerce.date().optional().nullable(),
  bankAccountId: z.string().optional().nullable(),
  reference: z.string().trim().max(80).optional().nullable(),
  slipUrl: zUploadedFile(1000).optional().nullable(),
  note: z.string().trim().max(500).optional().nullable(),
});

/** STN-008: record a safe drop or a bank lodgement. */
export const POST = defineRoute({
  auth: { kind: "tenant", permission: PERMISSIONS.TENANT_STATION_DAY_OPERATE.key, module: "STATION" },
  body: Body,
  handler: async ({ actor, body, params, meta }) => {
    const m = await recordCash(actor, params.id, body);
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
    return m;
  },
});
