import { randomInt } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { DomainError } from "@/lib/api/domain-error";

/**
 * FIN-009 (US-11.8, reworked for D-06): instead of a provider's dedicated
 * virtual account, each client gets a short transfer code to quote in the
 * narration when paying the business's own bank account. The bank statement
 * matcher (FIN-007) finds the code and records the payment on the client's
 * account. No money passes through OpsTrack.
 *
 * Codes are 8 characters, "CP" + 6 from an alphabet without look-alikes
 * (no 0/O, 1/I/L), unique per business.
 */

const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

export function newPaymentCode(): string {
  let s = "CP";
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

/** The client's code, created on first use. `rotate` replaces it (an old code stops matching). */
export async function ensurePaymentCode(tenantId: string, clientId: string, opts: { rotate?: boolean } = {}): Promise<{ code: string; created: boolean; previous: string | null }> {
  const client = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { id: true, paymentCode: true } });
  if (!client) throw new DomainError(404, "not_found", "Client not found.");
  if (client.paymentCode && !opts.rotate) return { code: client.paymentCode, created: false, previous: null };
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newPaymentCode();
    try {
      const res = await prisma.client.updateMany({ where: { id: clientId, tenantId, paymentCode: client.paymentCode }, data: { paymentCode: code } });
      if (res.count === 0) {
        // Someone set it at the same moment: use theirs.
        const now = await prisma.client.findFirst({ where: { id: clientId, tenantId }, select: { paymentCode: true } });
        if (now?.paymentCode) return { code: now.paymentCode, created: false, previous: null };
        continue;
      }
      return { code, created: true, previous: client.paymentCode };
    } catch (e) {
      if ((e as { code?: string })?.code !== "P2002") throw e;
    }
  }
  throw new DomainError(409, "conflict", "Couldn't create a unique code. Try again.");
}
