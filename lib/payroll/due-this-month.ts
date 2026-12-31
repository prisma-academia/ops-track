import { prisma } from "@/lib/db/client";

export type PayrollDueStaffRow = {
  userId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  stationId: string;
  stationName: string;
  stationCode: string;
};

/** Active station staff with no payroll expense (pending or approved) recorded this calendar month. */
export async function listPayrollDueThisMonth(params: {
  tenantId: string;
  organizationId?: string | null;
}): Promise<PayrollDueStaffRow[]> {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);

  const stations = await prisma.station.findMany({
    where: {
      tenantId: params.tenantId,
      ...(params.organizationId ? { organizationId: params.organizationId } : {}),
    },
    select: {
      id: true,
      name: true,
      code: true,
      staff: {
        where: { status: "ACTIVE" },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      },
    },
    orderBy: { name: "asc" },
  });

  const covered = await prisma.expense.findMany({
    where: {
      tenantId: params.tenantId,
      context: "STATION",
      category: "SALARY",
      status: { in: ["PENDING", "APPROVED"] },
      createdAt: { gte: monthStart },
      payeeUserId: { not: null },
    },
    select: { payeeUserId: true },
  });

  const coveredIds = new Set(covered.map((e) => e.payeeUserId).filter(Boolean) as string[]);

  const due: PayrollDueStaffRow[] = [];
  for (const station of stations) {
    for (const user of station.staff) {
      if (coveredIds.has(user.id)) continue;
      due.push({
        userId: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        stationId: station.id,
        stationName: station.name,
        stationCode: station.code,
      });
    }
  }

  return due;
}