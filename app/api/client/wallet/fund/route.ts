import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { requireClientActor } from "@/lib/auth/guards";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { initializeTransaction } from "@/lib/paystack";
import { clientPortalCallbackUrl } from "@/lib/payments/callback-url";
import { idempotent } from "@/lib/api/idempotency";

const FundSchema = z.object({
  amount: z.number().positive().min(100).max(50_000_000), // ₦100 – ₦50m
});

async function postHandler(request: Request) {
  try {
    await requireCsrf(request);
    const actor = await requireClientActor();
    const body = FundSchema.parse(await request.json());

    const client = await prisma.client.findUnique({
      where: { id: actor.clientId },
    });
    if (!client) {
      throw new DomainError(404, "not_found", "Client profile not found.");
    }

    // SEC-009: callback URL is built on the server (no open redirect).
    const callbackUrl = await clientPortalCallbackUrl(actor.tenantId);
    // Postpaid clients "Settle Debt": the payment reduces debt, it is not a top-up.
    const purpose = client.billingModel === "POSTPAID" ? "DEBT_SETTLEMENT" : "CLIENT_DEPOSIT";

    const paystack = await initializeTransaction({
      email: client.email,
      amountInNaira: body.amount,
      callbackUrl,
      metadata: {
        purpose,
        clientId: client.id,
        tenantId: actor.tenantId,
      },
    });

    return ok({
      authorization_url: paystack.authorization_url,
      reference: paystack.reference,
      access_code: paystack.access_code,
    });
  } catch (e) {
    return handleError(e);
  }
}

// ARCH-007: a retried submit with the same Idempotency-Key replays the first result.
export const POST = idempotent(postHandler);
