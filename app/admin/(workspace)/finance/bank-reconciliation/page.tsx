import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { reconcilableAccounts } from "@/lib/finance/bank-reconciliation";
import { PageHeader } from "@/components/shell";
import { BankReconciliation } from "./reconciliation";

export const metadata = { title: "Bank reconciliation" };

/** FIN-007 (US-4.3): import bank statements and match each credit to what the books expect at the bank. */
export default async function BankReconciliationPage() {
  const actor = await requireTenantPage();
  const accounts = await reconcilableAccounts(actor);
  const canWrite = hasPermission(actor, PERMISSIONS.TENANT_BANK_ACCOUNTS_WRITE.key) || hasPermission(actor, PERMISSIONS.TENANT_FLEET_BANK_ACCOUNTS_WRITE.key);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Bank reconciliation" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Import the statement your bank gives you (CSV). Each money-in line is matched to a lodgement, a day&apos;s POS takings, a transfer sale or a client payment. Lines that quote a client&apos;s transfer code or an invoice number are credited to that client. Bank charges and interest can be explained with a note.
      </p>
      {accounts.length === 0 ? (
        <p className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">You need bank account access, and at least one bank account, to reconcile statements.</p>
      ) : (
        <BankReconciliation accounts={accounts} canWrite={canWrite} />
      )}
    </div>
  );
}
