import { prisma } from "@/lib/db/client";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { listTerminals } from "@/lib/finance/pos-terminals";
import { PageHeader } from "@/components/shell";
import { PosTerminals } from "./terminals";

export const metadata = { title: "POS terminals" };

/** FIN-008 (US-4.5): the POS terminal register and settlements per terminal and day. */
export default async function PosTerminalsPage() {
  const actor = await requireTenantPage();
  if (!hasPermission(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_READ.key)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="POS terminals" />
        <p className="text-sm text-muted-foreground">You need station bank account access to see the POS terminals.</p>
      </div>
    );
  }
  const [terminals, stations, accounts] = await Promise.all([
    listTerminals(actor.tenantId),
    prisma.station.findMany({ where: { tenantId: actor.tenantId }, select: { id: true, name: true }, orderBy: { name: "asc" } }),
    prisma.bankAccount.findMany({ where: { tenantId: actor.tenantId, scope: "STATION", isActive: true }, select: { id: true, bankName: true, accountName: true, accountNumber: true }, orderBy: { bankName: "asc" } }),
  ]);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="POS terminals" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Register each card terminal with the station it is at and the account its takings settle into. Each day&apos;s POS takings are then checked against the credit on the bank statement (Bank reconciliation), and the difference shows the card fee.
      </p>
      <PosTerminals
        terminals={terminals}
        stations={stations}
        accounts={accounts.map((a) => ({ id: a.id, label: `${a.bankName} · ${a.accountName} · ****${a.accountNumber.slice(-4)}` }))}
        canWrite={hasPermission(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key)}
      />
    </div>
  );
}
