import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { DataTableToolbar } from "@/components/data-table-toolbar";
import { PaymentsTable } from "./table";
import { PaymentsInsights } from "./payments-insights";
import { DataTableFilterDrawer } from "@/components/data-table-filter-drawer";
import { LogPaymentModal } from "@/components/fleet/payments/log-payment-modal";
import { fleetLedgerWhere, STATION_LEDGER_CATEGORIES } from "@/lib/finance/fleet-ledger";
import {
  formatTransactionCategoryLabel,
  resolveTransactionCounterpartyName,
} from "@/lib/finance/transaction-labels";

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string; type?: string; category?: string; bankAccountId?: string; minAmt?: string; maxAmt?: string; page?: string; take?: string }>;
}) {
  const actor = await requireTenantPage(PERMISSIONS.TENANT_FLEET_PAYMENTS_READ.key);
  const { from, to, type, category, bankAccountId, minAmt, maxAmt, page: pageParam, take: takeParam } = await searchParams;

  const page = Math.max(1, parseInt(pageParam || "1", 10) || 1);
  const take = Math.min(100, Math.max(1, parseInt(takeParam || "25", 10) || 25));
  const skip = (page - 1) * take;

  const fleetBase = fleetLedgerWhere({ tenantId: actor.tenantId });
  const where: any = { ...fleetBase };
  if (type) where.type = type;
  if (category && !STATION_LEDGER_CATEGORIES.includes(category as (typeof STATION_LEDGER_CATEGORIES)[number])) {
    where.category = category;
  }
  if (bankAccountId) where.bankAccountId = bankAccountId;
  if (minAmt || maxAmt) {
    where.amount = {
      ...(minAmt ? { gte: Number(minAmt) } : {}),
      ...(maxAmt ? { lte: Number(maxAmt) } : {}),
    };
  }
  if (from || to) {
    where.createdAt = {
      ...(from ? { gte: new Date(from) } : {}),
      ...(to ? { lte: new Date(new Date(to).setHours(23, 59, 59, 999)) } : {}),
    };
  }

  // Aggregates: fleet ledger only (exclude station retail sales / station expenses)
  const [byType, byCategory] = await Promise.all([
    prisma.transaction.groupBy({
      by: ["type"],
      where: fleetBase,
      _sum: { amount: true },
      _count: { _all: true },
    }),
    prisma.transaction.groupBy({
      by: ["category"],
      where: fleetBase,
      _sum: { amount: true },
      _count: { _all: true },
    }),
  ]);
  const flow = (t: "INFLOW" | "OUTFLOW") => {
    const row = byType.find((r) => r.type === t);
    return { count: row?._count._all ?? 0, amount: Number(row?._sum.amount ?? 0) };
  };
  const insights = {
    inflow: flow("INFLOW"),
    outflow: flow("OUTFLOW"),
    categories: byCategory
      .map((r) => ({
        category: r.category as string,
        amount: Number(r._sum.amount ?? 0),
        count: r._count._all,
      }))
      .filter((r) => r.amount > 0)
      .sort((x, y) => y.amount - x.amount),
  };

  // Get distinct categories for filter options
  const categories = await prisma.transaction.findMany({
    where: fleetBase,
    select: { category: true },
    distinct: ["category"],
    orderBy: { category: "asc" },
  });
  const categoryOptions = categories.map(c => ({
    value: c.category,
    label: formatTransactionCategoryLabel(c.category),
  }));

  // Get fleet bank accounts for combobox
  const banks = await prisma.bankAccount.findMany({
    where: { tenantId: actor.tenantId, scope: "FLEET" },
    select: { id: true, bankName: true, accountNumber: true },
    orderBy: { bankName: "asc" },
  });
  const bankOptions = banks.map(b => ({
    value: b.id,
    label: `${b.bankName} - ${b.accountNumber}`,
  }));

  // Filtered + paginated data
  const [totalCount, transactions] = await Promise.all([
    prisma.transaction.count({ where }),
    prisma.transaction.findMany({
      where,
      include: {
        bankAccount: true,
        customer: { select: { name: true } },
        supplier: { select: { name: true } },
        station: { select: { name: true, code: true } },
        transporter: { select: { name: true } },
        organization: { select: { name: true } },
        truck: { select: { plateNumber: true, name: true } },
        order: { select: { reference: true, supplier: true } },
        transport: {
          select: {
            id: true,
            destination: true,
            isOneTime: true,
            oneTimeTransporterName: true,
            oneTimeTruckPlate: true,
            transporter: { select: { name: true } },
            truck: { select: { plateNumber: true, name: true } },
            order: { select: { reference: true, supplier: true } },
          },
        },
        delivery: {
          select: {
            customer: { select: { name: true } },
            station: { select: { name: true, code: true } },
            organization: { select: { name: true } },
            transport: {
              select: {
                destination: true,
                oneTimeTransporterName: true,
                transporter: { select: { name: true } },
              },
            },
          },
        },
        expense: {
          select: {
            payeeUser: {
              select: {
                firstName: true,
                lastName: true,
                email: true,
              },
            },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      skip,
      take,
    }),
  ]);

  const rows = transactions.map((t) => {
    const isOutflow = t.type === "OUTFLOW";
    const resolvedName = resolveTransactionCounterpartyName(t);
    const counterpartyName = resolvedName || (isOutflow ? "General Fleet Outflow" : "Direct Inflow");

    return {
      id: t.id,
      reference: t.reference || t.id.substring(0, 8).toUpperCase(),
      type: t.type,
      category: t.category,
      counterpartyName,
      amount: Number(t.amount),
      paymentMethod: t.paymentMethod || "Bank Transfer",
      bankAccount: t.bankAccount ? `${t.bankAccount.bankName} - ${t.bankAccount.accountNumber}` : null,
      createdAt: t.createdAt.toISOString(),
      tripDestination: t.transport?.destination || t.delivery?.transport?.destination || null,
      description: t.description || null,
    };
  });


  const totalPages = Math.ceil(totalCount / take);

  return (
    <div className="space-y-6">
      <DataTableToolbar
        title="Payments Module"
        description="View and manage all incoming and outgoing fleet payments."
        action={<LogPaymentModal />}
      />

      <PaymentsInsights data={insights} />

      {/* Table Section */}
      <PaymentsTable
        data={rows}
        serverPagination={{
          page,
          pageSize: take,
          totalCount,
          totalPages,
          hasNextPage: page < totalPages,
          hasPreviousPage: page > 1,
        }}
        filterNode={
          <DataTableFilterDrawer
            filters={[
              {
                type: "combobox",
                paramName: "bankAccountId",
                label: "Bank Account",
                options: bankOptions,
              },
              {
                type: "select",
                paramName: "type",
                label: "Type",
                options: [
                  { value: "INFLOW", label: "Inflow" },
                  { value: "OUTFLOW", label: "Outflow" },
                ],
              },
              {
                type: "select",
                paramName: "category",
                label: "Category",
                options: categoryOptions,
              },
              {
                type: "number-range",
                label: "Amount Range",
                fromParam: "minAmt",
                toParam: "maxAmt",
              },
              {
                type: "date-range",
                label: "Date Range",
                fromParam: "from",
                toParam: "to",
              },
            ]}
          />
        }
      />
    </div>
  );
}
