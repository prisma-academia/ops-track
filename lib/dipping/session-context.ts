import { expectedOpeningFromLastClose, sumWaybillNetAfter } from "@/lib/dipping/expected-opening";
import { netTransferLitres } from "@/lib/inventory/transfers";

// Extended tenant Prisma client is not assignable to Prisma.TransactionClient.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type DippingDb = any;

/**
 * Expected stick reading when opening a new session (last close + deliveries since).
 * INV-003: inter-station transfers since the last close count like receipts (in − out).
 */
export async function fetchExpectedOpeningForNewSession(
  db: DippingDb,
  tankId: string,
  tenantId: string,
): Promise<{ expected: number | null; lastClosingAt: Date | null }> {
  const lastSession = await db.dippingSession.findFirst({
    where: { tankId, tenantId },
    orderBy: { openedAt: "desc" },
    include: { closings: { orderBy: { recordedAt: "desc" }, take: 1 } },
  });

  if (!lastSession?.closings?.length) {
    return { expected: null, lastClosingAt: null };
  }

  const lastClosing = lastSession.closings[0];
  const [deliveries, transfers] = await Promise.all([
    db.waybillDipping.findMany({
      where: {
        tankId,
        dischargedAt: { gt: lastClosing.recordedAt }, // INV-002: timed by the after-dip
      },
    }),
    netTransferLitres(db, { tenantId, tankId, after: lastClosing.recordedAt, upTo: new Date() }),
  ]);

  const expected = expectedOpeningFromLastClose(
    lastClosing.closingLiters.toNumber(),
    sumWaybillNetAfter(deliveries) + transfers,
  );

  return { expected, lastClosingAt: lastClosing.recordedAt };
}

/**
 * Expected opening for a session that already exists (previous session close +
 * waybills and transfers before this open).
 */
export async function fetchExpectedOpeningBeforeSession(
  db: DippingDb,
  session: { id: string; tankId: string; tenantId: string; openedAt: Date },
): Promise<number | null> {
  const priorSession = await db.dippingSession.findFirst({
    where: {
      tankId: session.tankId,
      tenantId: session.tenantId,
      openedAt: { lt: session.openedAt },
    },
    orderBy: { openedAt: "desc" },
    include: { closings: { orderBy: { recordedAt: "desc" }, take: 1 } },
  });

  if (!priorSession?.closings?.length) {
    return null;
  }

  const lastClosing = priorSession.closings[0];
  const [deliveries, transfers] = await Promise.all([
    db.waybillDipping.findMany({
      where: {
        tankId: session.tankId,
        dischargedAt: { gt: lastClosing.recordedAt, lt: session.openedAt }, // INV-002: timed by the after-dip
      },
    }),
    // Same open-ended window as the waybills: strictly before the opening.
    netTransferLitres(db, {
      tenantId: session.tenantId,
      tankId: session.tankId,
      after: lastClosing.recordedAt,
      upTo: new Date(session.openedAt.getTime() - 1),
    }),
  ]);

  return expectedOpeningFromLastClose(
    lastClosing.closingLiters.toNumber(),
    sumWaybillNetAfter(deliveries) + transfers,
  );
}

type SessionRow = {
  id: string;
  tankId: string;
  openedAt: Date;
  closings: { closingLiters: { toNumber?: () => number } | number; recordedAt: Date }[];
};

type ReceiptRow = {
  tankId: string;
  beforeLiters: { toNumber?: () => number } | number;
  afterLiters: { toNumber?: () => number } | number | null;
  /** Waybill dips fall back to createdAt; transfer rows (INV-003) carry only dischargedAt. */
  createdAt?: Date;
  dischargedAt?: Date | null;
};

function dec(v: { toNumber?: () => number } | number): number {
  return typeof v === "number" ? v : v.toNumber?.() ?? Number(v);
}

/**
 * Synchronous expected opening for admin lists (preloaded sessions + receipt rows).
 * Pass the waybill dips together with `transferReceiptRows` (INV-003) so
 * transfers in and out between the previous close and this opening count.
 */
export function expectedOpeningBeforeSessionFromRows(
  session: SessionRow,
  allSessions: SessionRow[],
  receiptRows: ReceiptRow[],
): number | null {
  const prior = allSessions
    .filter((s) => s.tankId === session.tankId && s.openedAt < session.openedAt)
    .sort((a, b) => b.openedAt.getTime() - a.openedAt.getTime())[0];

  if (!prior?.closings?.length) {
    return null;
  }

  const lastClosing = [...prior.closings].sort(
    (a, b) => b.recordedAt.getTime() - a.recordedAt.getTime(),
  )[0];

  const deliveries = receiptRows.filter((w) => {
    const at = w.dischargedAt ?? w.createdAt;
    return (
      w.tankId === session.tankId &&
      at != null &&
      at > lastClosing.recordedAt &&
      at < session.openedAt &&
      w.afterLiters != null
    );
  });

  return expectedOpeningFromLastClose(dec(lastClosing.closingLiters), sumWaybillNetAfter(deliveries));
}
