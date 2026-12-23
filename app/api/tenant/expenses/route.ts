import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireTenantActor, PERMISSIONS } from "@/lib/auth/guards";
import { audit, requestMeta } from "@/lib/auth/audit";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { parsePagination, buildPageMeta, parseOffsetPagination, buildOffsetPageMeta } from "@/lib/api/pagination";
import { idempotent } from "@/lib/api/idempotency";
import { announceExpenseSubmitted } from "@/lib/notifications/action-links";

const CreateExpenseSchema = z.object({
  stationId: z.string().min(1, "Station is required"),
  category: z.enum(["FUEL_FOR_GEN", "MAINTENANCE", "UTILITIES", "STATIONERY", "OTHER"]),
  paymentMethod: z.enum(["CASH", "POS", "BANK_TRANSFER", "CHEQUE", "DEPOSIT"]),
  amount: z.coerce.number().positive("Amount must be greater than 0"),
  description: z.string().min(1, "Description is required").max(500),
  receiptUrl: z.string().optional().nullable(),
  bankAccountId: z.string().optional().nullable(),
});

export async function GET(request: Request) {
  try {
    const actor = await requireTenantActor(PERMISSIONS.TENANT_EXPENSES_READ.key, "STATION");
    const url = new URL(request.url);
    const useOffset = url.searchParams.has("page");
    const stationId = url.searchParams.get("stationId") || undefined;
    const category = url.searchParams.get("category") || undefined;
    const paymentMethod = url.searchParams.get("paymentMethod") || undefined;
    const status = url.searchParams.get("status") || undefined;
    const amountMinRaw = url.searchParams.get("amountMin");
    const amountMaxRaw = url.searchParams.get("amountMax");
    const amountMin = amountMinRaw ? Number(amountMinRaw) : undefined;
    const amountMax = amountMaxRaw ? Number(amountMaxRaw) : undefined;
    const dateStart = url.searchParams.get("dateStart")
      ? new Date(url.searchParams.get("dateStart") as string)
      : undefined;
    const dateEnd = url.searchParams.get("dateEnd")
      ? new Date(url.searchParams.get("dateEnd") as string)
      : undefined;
    if (dateStart) dateStart.setHours(0, 0, 0, 0);
    if (dateEnd) dateEnd.setHours(23, 59, 59, 999);

    const amountFilter =
      (amountMin !== undefined && !Number.isNaN(amountMin)) ||
      (amountMax !== undefined && !Number.isNaN(amountMax))
        ? {
            amount: {
              ...(amountMin !== undefined && !Number.isNaN(amountMin) ? { gte: amountMin } : {}),
              ...(amountMax !== undefined && !Number.isNaN(amountMax) ? { lte: amountMax } : {}),
            },
          }
        : {};
    const dateFilter =
      dateStart || dateEnd
        ? { createdAt: { ...(dateStart ? { gte: dateStart } : {}), ...(dateEnd ? { lte: dateEnd } : {}) } }
        : {};

    const include = {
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
      ticket: {
        select: { id: true, title: true, status: true, category: true },
      },
    };

    const where: any = {
      tenantId: actor.tenantId,
      context: "STATION",
      ...(stationId ? { stationId } : {}),
      ...(category && category !== "ALL" ? { category: category as any } : {}),
      ...(paymentMethod && paymentMethod !== "ALL" ? { paymentMethod: paymentMethod as any } : {}),
      ...(status && status !== "ALL" ? { status: status as any } : {}),
      ...amountFilter,
      ...dateFilter,
    };

    if (useOffset) {
      const { page, take, skip } = parseOffsetPagination(url.searchParams);
      const [totalCount, rows] = await Promise.all([
        prisma.expense.count({ where }),
        prisma.expense.findMany({
          where,
          orderBy: { createdAt: "desc" },
          take,
          skip,
          include,
        }),
      ]);
      return ok(rows, buildOffsetPageMeta(totalCount, page, take));
    } else {
      const { cursor, take } = parsePagination(url.searchParams);

      const rows = await prisma.expense.findMany({
        where,
        orderBy: { createdAt: "desc" },
        take,
        ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
        include,
      });

      return ok(rows, buildPageMeta(rows, take));
    }
  } catch (e) {
    return handleError(e);
  }
}

async function postHandler(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireTenantActor(PERMISSIONS.TENANT_EXPENSES_WRITE.key, "STATION");
    const body = CreateExpenseSchema.parse(await request.json());
    const meta = requestMeta(request);

    // Verify station ownership
    const station = await prisma.station.findUnique({ where: { id: body.stationId } });
    if (!station || station.tenantId !== actor.tenantId) {
      throw new DomainError(404, "not_found", "Station not found.");
    }

    if (body.paymentMethod !== "CASH" && !body.bankAccountId) {
      throw new DomainError(400, "invalid_input", "Bank account is required for non-cash payments.");
    }

    const expense = await prisma.expense.create({
      data: {
        tenantId: actor.tenantId,
        stationId: body.stationId,
        context: "STATION",
        category: body.category,
        paymentMethod: body.paymentMethod,
        amount: body.amount,
        description: body.description,
        receiptUrl: body.receiptUrl ?? null,
        bankAccountId: body.paymentMethod === "CASH" ? null : body.bankAccountId,
        status: "PENDING",
        recordedById: actor.userId,
      },
      include: {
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
      },
    });

    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "expense.record",
      tenantId: actor.tenantId,
      targetType: "Expense",
      targetId: expense.id,
      after: { amount: expense.amount, category: expense.category, stationId: expense.stationId } as object,
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    // NOT-005: approvers get a one-tap approval link.
    await announceExpenseSubmitted(expense);

    return ok(expense);
  } catch (e) {
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
