import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { assertStationPayrollPayee } from "@/lib/finance/payroll-payee";

const payrollInclude = {
  station: {
    select: {
      id: true,
      name: true,
      code: true,
    },
  },
  bankAccount: {
    select: {
      id: true,
      bankName: true,
      accountNumber: true,
      accountName: true,
    },
  },
  recordedBy: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
    },
  },
  approvedBy: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
    },
  },
  payeeUser: {
    select: {
      id: true,
      email: true,
      firstName: true,
      lastName: true,
    },
  },
} as const;

function payrollBaseWhere(tenantId: string) {
  return {
    tenantId,
    context: "STATION" as const,
    category: "SALARY" as const,
  };
}

const CreatePayrollSchema = z.object({
  stationId: z.string().min(1),
  payeeUserId: z.string().min(1),
  paymentMethod: z.enum(["CASH", "POS", "BANK_TRANSFER", "CHEQUE", "DEPOSIT"]),
  amount: z.coerce.number().positive(),
  description: z.string().min(1).max(500),
  receiptUrl: z.string().optional().nullable(),
  bankAccountId: z.string().optional().nullable(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_EXPENSES_READ.key, "STATION");
    const url = new URL(request.url);
    const { page, take, skip } = parseOffsetPagination(url.searchParams);
    const stationId = url.searchParams.get("stationId") || undefined;
    const status = url.searchParams.get("status") || undefined;

    const where = {
      ...payrollBaseWhere(actor.tenantId),
      ...(stationId ? { stationId } : {}),
      ...(status && status !== "ALL" ? { status: status as "PENDING" | "APPROVED" | "REJECTED" } : {}),
    };

    const [totalCount, rows] = await Promise.all([
      prisma.expense.count({ where }),
      prisma.expense.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take,
        skip,
        include: payrollInclude,
      }),
    ]);

    return ok(rows, buildOffsetPageMeta(totalCount, page, take));
  } catch (e) {
    return handleError(e);
  }
}

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_EXPENSES_WRITE.key, "STATION");
    const body = CreatePayrollSchema.parse(await request.json());
    const meta = requestMeta(request);

    const station = await prisma.station.findUnique({ where: { id: body.stationId } });
    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    await assertStationPayrollPayee({
      tenantId: actor.tenantId,
      stationId: body.stationId,
      payeeUserId: body.payeeUserId,
      actor,
    });

    if (body.paymentMethod !== "CASH" && !body.bankAccountId) {
      throw new DomainError(400, "invalid_input", "Bank account is required for non-cash payments.");
    }

    const expense = await prisma.expense.create({
      data: {
        tenantId: actor.tenantId,
        stationId: body.stationId,
        context: "STATION",
        category: "SALARY",
        paymentMethod: body.paymentMethod,
        amount: body.amount,
        description: body.description,
        receiptUrl: body.receiptUrl ?? null,
        bankAccountId: body.paymentMethod === "CASH" ? null : body.bankAccountId,
        payeeUserId: body.payeeUserId,
        status: "PENDING",
        recordedById: actor.userId,
      },
      include: payrollInclude,
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "payroll.record",
      tenantId: actor.tenantId,
      targetType: "Expense",
      targetId: expense.id,
      after: { amount: expense.amount, stationId: expense.stationId, payeeUserId: body.payeeUserId } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });

    return ok(expense);
  } catch (e) {
    return handleError(e);
  }
}