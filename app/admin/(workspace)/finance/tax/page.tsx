import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { todayFor } from "@/lib/finance/bank-reconciliation";
import { PERIOD_RE, taxReport } from "@/lib/tax/report";
import { getTaxProfile, listTaxRules, ruleInForce } from "@/lib/tax/rules";
import { eInvoiceQueue } from "@/lib/tax/einvoice/service";
import { eInvoiceAvailability } from "@/lib/tax/einvoice/transports";
import { PageHeader } from "@/components/shell";
import { TaxWorkspace } from "./tax-workspace";

export const metadata = { title: "Tax" };

/** FIN-011 (US-16.2): VAT and WHT rules, the monthly tax report, and NRS e-invoicing. */
export default async function TaxPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const actor = await requireTenantPage();
  if (!hasPermission(actor, PERMISSIONS.TENANT_PROFIT_REPORTS_READ.key)) {
    return (
      <div className="flex flex-col gap-6">
        <PageHeader title="Tax" />
        <p className="text-sm text-muted-foreground">You need profit report access to see tax.</p>
      </div>
    );
  }
  const params = await searchParams;
  const today = await todayFor(actor.tenantId);
  const period = params.period && PERIOD_RE.test(params.period) ? params.period : today.slice(0, 7);
  const [report, rules, profile, queue, availability] = await Promise.all([taxReport(actor.tenantId, period), listTaxRules(actor.tenantId), getTaxProfile(actor.tenantId), eInvoiceQueue(actor.tenantId), eInvoiceAvailability(actor.tenantId)]);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Tax" />
      <p className="max-w-3xl text-sm text-muted-foreground">
        Set the VAT charged on what you sell and the withholding tax (WHT) on what you pay suppliers, by product or service. Invoices and payments use the rate in force on their date, post the tax to the books, and show up in the monthly report below.
      </p>
      <TaxWorkspace
        period={period}
        maxPeriod={today.slice(0, 7)}
        report={report}
        rules={rules.map((r) => ({
          id: r.id, kind: r.kind, appliesTo: r.appliesTo, itemCode: r.itemCode, name: r.name, ratePercent: r.ratePercent.toString(),
          effectiveFrom: r.effectiveFrom.toISOString().slice(0, 10), effectiveTo: r.effectiveTo?.toISOString().slice(0, 10) ?? null,
          active: r.active, inForce: ruleInForce(r, today),
        }))}
        profile={profile}
        availability={{ stub: availability.stub, nrs: availability.nrs }}
        queue={queue.map((q) => ({ id: q.id, kind: q.kind, invoiceId: q.invoiceId, number: q.number, status: q.status, attempts: q.attempts, lastError: q.lastError, nextAttemptAt: q.nextAttemptAt?.toISOString() ?? null }))}
        today={today}
        isOwner={actor.isOwner}
        canRetry={hasPermission(actor, PERMISSIONS.TENANT_CLIENTS_WRITE.key)}
      />
    </div>
  );
}
