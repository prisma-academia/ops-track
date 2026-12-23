import type { Metadata } from "next";
import { CircleCheck, OctagonAlert, TriangleAlert } from "lucide-react";
import { loadTenantPageContext } from "@/lib/db/page-context";
import { verifyDocument, type VerifyResult } from "@/lib/documents/service";
import { readDocumentToken } from "@/lib/documents/tokens";

export const metadata: Metadata = { title: "Check a document", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * UX-010: the page a document's QR code opens. Anyone may check that a
 * printed invoice, receipt, waybill or statement was issued by this workspace
 * and has not changed since it was printed. It shows only the facts printed
 * on the document's face (no line items, no account balances).
 */
export default async function VerifyDocumentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const page = await loadTenantPageContext();
  // A code must be opened on the workspace that issued it.
  const claimed = readDocumentToken(token, "verify");
  const wrongHost = page.mode === "tenant" && !!page.tenant && !!claimed && claimed.tenantId !== page.tenant.id;
  const result: VerifyResult = wrongHost ? { state: "invalid" } : await verifyDocument(token);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-muted/40 p-6">
      <div className="w-full max-w-md rounded-xl border bg-background p-6 shadow-sm">
        {result.state === "invalid" ? (
          <Verdict icon="bad" title="Not a valid document code">
            This code was not issued by OpsTrack for this workspace, or it was copied wrongly. Treat the document as unverified and contact the issuer.
          </Verdict>
        ) : result.state === "missing" ? (
          <Verdict icon="warn" title="Document no longer on record">
            {result.issuer} has no current record of this document (it may have been withdrawn). Contact them before relying on it.
          </Verdict>
        ) : (
          <>
            {result.state === "genuine" ? (
              <Verdict icon="ok" title="Genuine document">
                Issued by {result.issuer}. The figures below match their records today.
              </Verdict>
            ) : (
              <Verdict icon="warn" title="Changed since it was printed">
                Issued by {result.issuer}, but their record has changed since this copy was printed. Compare the figures below with the paper copy.
              </Verdict>
            )}
            <dl className="mt-5 grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
              <dt className="text-muted-foreground">Document</dt>
              <dd className="font-medium">{result.facts.title}</dd>
              <dt className="text-muted-foreground">Number</dt>
              <dd className="font-medium tabular-nums">{result.facts.number}</dd>
              <dt className="text-muted-foreground">Date</dt>
              <dd className="tabular-nums">{result.facts.date}</dd>
              {result.facts.amount ? (
                <>
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="tabular-nums">{result.facts.amount}</dd>
                </>
              ) : null}
              {result.facts.status ? (
                <>
                  <dt className="text-muted-foreground">Status today</dt>
                  <dd>{result.facts.status}</dd>
                </>
              ) : null}
              {result.facts.party ? (
                <>
                  <dt className="text-muted-foreground">For</dt>
                  <dd>{result.facts.party}</dd>
                </>
              ) : null}
            </dl>
          </>
        )}
        <p className="mt-6 text-xs text-muted-foreground">Checked {new Date().toISOString().slice(0, 16).replace("T", " ")} UTC by OpsTrack.</p>
      </div>
    </main>
  );
}

function Verdict({ icon, title, children }: { icon: "ok" | "warn" | "bad"; title: string; children: React.ReactNode }) {
  const Icon = icon === "ok" ? CircleCheck : icon === "warn" ? TriangleAlert : OctagonAlert;
  const tone = icon === "ok" ? "text-success-soft-foreground" : icon === "warn" ? "text-warning-soft-foreground" : "text-destructive-soft-foreground";
  return (
    <div className="flex gap-3">
      <Icon aria-hidden="true" className={`mt-0.5 size-6 shrink-0 ${tone}`} />
      <div>
        <h1 className="text-lg font-semibold">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{children}</p>
      </div>
    </div>
  );
}
