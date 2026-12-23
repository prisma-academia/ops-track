import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/client";
import { runWithContext } from "@/lib/db/tenant-context";
import { env } from "@/lib/env";
import { isPaystackPurpose, planWalletEffect, verifyPaystackSignature } from "@/lib/payments/paystack-webhook";
import { applyToInvoices } from "@/lib/payments/allocation";
import { postClientPaymentQuietly } from "@/lib/ledger/client-payments";

/**
 * SEC-009: Paystack charge webhook.
 * - constant-time HMAC-SHA512 over the raw body
 * - NGN only; amount taken from the signed payload (kobo → naira)
 * - all balance changes happen in one transaction that row-locks the client,
 *   so concurrent duplicate deliveries cannot double-credit
 * - idempotent on (tenantId, reference, type); the DB unique index is the
 *   backstop (migration in prisma/migrations, see OPS-003)
 * - debt settlement reduces debt; overpayment is kept as wallet credit
 */
class AlreadyProcessed extends Error {}

export async function POST(request: Request) {
  const rawBody = await request.text();
  const secret = env.PAYSTACK_SECRET_KEY || "";
  if (!verifyPaystackSignature(rawBody, request.headers.get("x-paystack-signature"), secret)) {
    return NextResponse.json({ message: "Invalid signature" }, { status: 401 });
  }

  let payload: { event?: string; data?: Record<string, unknown> };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ message: "Invalid JSON" }, { status: 400 });
  }
  const data = (payload.data ?? {}) as {
    status?: string;
    reference?: string;
    amount?: number;
    currency?: string;
    metadata?: Record<string, unknown>;
  };
  if (payload.event !== "charge.success" || data.status !== "success") {
    return NextResponse.json({ received: true, ignored: true });
  }

  const metadata = data.metadata ?? {};
  const purpose = metadata.purpose;
  const clientId = typeof metadata.clientId === "string" ? metadata.clientId : null;
  const tenantId = typeof metadata.tenantId === "string" ? metadata.tenantId : null;
  const invoiceId = typeof metadata.invoiceId === "string" ? metadata.invoiceId : null;
  const reference = data.reference ? String(data.reference) : "";
  if (!clientId || !tenantId || !reference || !isPaystackPurpose(purpose)) {
    return NextResponse.json({ received: true, ignored: true });
  }
  if ((data.currency ?? "NGN") !== "NGN" || !Number.isInteger(data.amount) || (data.amount as number) <= 0) {
    console.warn("[paystack] rejected charge with unexpected currency/amount", { reference });
    return NextResponse.json({ received: true, ignored: true });
  }
  const amount = (data.amount as number) / 100;

  try {
    const result = await runWithContext({ mode: "tenant-client", tenantId }, () =>
      prisma.$transaction(async (tx) => {
        // Serialise all wallet changes for this client: a no-op UPDATE takes
        // the row lock and holds it until commit.
        const locked = await tx.client.updateMany({
          where: { id: clientId, tenantId },
          data: { depositBalance: { increment: 0 } },
        });
        if (locked.count === 0) return { status: 404 as const };

        const seen = await tx.clientWalletLedger.findFirst({ where: { tenantId, reference }, select: { id: true } });
        if (seen) throw new AlreadyProcessed();

        const client = await tx.client.findUnique({
          where: { id: clientId },
          select: { depositBalance: true, outstandingDebt: true },
        });
        if (!client) return { status: 404 as const };

        const invoice =
          purpose === "INVOICE_PAYMENT" && invoiceId
            ? await tx.clientInvoice.findFirst({
                where: { id: invoiceId, tenantId, clientId },
                select: { id: true, status: true, totalAmount: true },
              })
            : null;

        const plan = planWalletEffect({
          purpose,
          amount,
          depositBalance: Number(client.depositBalance),
          outstandingDebt: Number(client.outstandingDebt),
          invoice: invoice ? { status: invoice.status, totalAmount: Number(invoice.totalAmount) } : null,
        });

        await tx.client.update({
          where: { id: clientId },
          data: { depositBalance: plan.depositBalance, outstandingDebt: plan.outstandingDebt },
        });
        for (const line of plan.lines) {
          await tx.clientWalletLedger.create({
            data: {
              tenantId,
              clientId,
              type: line.type,
              amount: line.amount,
              balanceBefore: line.balanceBefore,
              balanceAfter: line.balanceAfter,
              reference,
              description: line.description,
            },
          });
        }
        // FIN-002: the part that reduced debt settles open invoices (the chosen one
        // first, then oldest first); part payments leave an invoice PART_PAID.
        const toDebt = plan.lines.filter((l) => l.type !== "PAYSTACK_DEPOSIT").reduce((sum, l) => sum + l.amount, 0);
        await applyToInvoices(tx, { tenantId, clientId, reference, amount: toDebt, chosenInvoiceId: invoice?.id ?? null });
        return { status: 200 as const };
      }),
    );
    if (result.status === 404) {
      return NextResponse.json({ received: true, ignored: true, reason: "client_not_found" });
    }
    // DM-003: the double-entry ledger, after the money is safely recorded.
    await runWithContext({ mode: "tenant-client", tenantId }, () => postClientPaymentQuietly(tenantId, reference));
    return NextResponse.json({ received: true });
  } catch (error) {
    if (error instanceof AlreadyProcessed || (error as { code?: string })?.code === "P2002") {
      return NextResponse.json({ received: true, already_processed: true });
    }
    console.error("[paystack] webhook failed", { reference, error });
    return NextResponse.json({ message: "Webhook handler failed" }, { status: 500 });
  }
}
