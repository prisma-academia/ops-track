import type { Metadata } from "next";
import Link from "next/link";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { DomainError } from "@/lib/api/domain-error";
import { viewActionLink, type ExpenseLinkView } from "@/lib/notifications/action-links";
import { formatMoney } from "@/lib/format";
import { PageHeader } from "@/components/shell";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ApproveActions } from "./approve-actions";

export const metadata: Metadata = { title: "Review an expense" };

const when = (iso: string) => new Date(iso).toLocaleString("en-NG", { timeZone: "Africa/Lagos", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const words = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

/**
 * NOT-005 (US-15.3): the page an approval link opens. It needs the person the
 * link was sent to to be signed in; the decision itself goes through
 * `/api/tenant/action-links`, which checks every approval rule again.
 */
export default async function ApproveFromLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const actor = await requireTenantPage();
  const { token } = await params;
  let view: ExpenseLinkView | null = null;
  let problem: string | null = null;
  try {
    view = await viewActionLink(actor, decodeURIComponent(token));
  } catch (err) {
    if (!(err instanceof DomainError)) throw err;
    problem = err.message;
  }

  return (
    <div className="mx-auto w-full max-w-xl space-y-6">
      <PageHeader title="Review an expense" />
      {problem || !view ? (
        <Card className="space-y-3 p-6">
          <p className="text-sm" role="status">{problem ?? "This link can't be used."}</p>
          <Link href="/admin/finance/expenses" className="text-sm font-medium underline underline-offset-4">Go to Expenses</Link>
        </Card>
      ) : (
        <Card className="space-y-5 p-6">
          <div className="space-y-1">
            <p className="text-3xl font-semibold tabular-nums">{formatMoney(view.expense.amount)}</p>
            <p className="text-sm text-muted-foreground">
              {words(view.expense.category)} at {view.expense.stationName ?? "a station"} · {words(view.expense.paymentMethod)}
            </p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">What for</dt>
            <dd>{view.expense.description}</dd>
            <dt className="text-muted-foreground">Recorded by</dt>
            <dd>{view.expense.recordedBy}, {when(view.expense.createdAt)}</dd>
            <dt className="text-muted-foreground">Status</dt>
            <dd><Badge variant={view.expense.status === "PENDING" ? "secondary" : "default"}>{view.expense.status === "PENDING" ? "Waiting for approval" : words(view.expense.status)}</Badge></dd>
            <dt className="text-muted-foreground">Link expires</dt>
            <dd>{when(view.expiresAt)}</dd>
          </dl>
          {view.decided ? (
            <p className="text-sm" role="status">This expense has already been decided, so there is nothing to do here.</p>
          ) : (
            <ApproveActions token={decodeURIComponent(token)} amountLabel={formatMoney(view.expense.amount)} needsPassword={view.needsPassword} />
          )}
        </Card>
      )}
    </div>
  );
}
