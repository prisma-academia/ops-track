import { DomainError } from "@/lib/api/domain-error";
import { fetchExpectedOpeningBeforeSession } from "@/lib/dipping/session-context";
import { formatLitres } from "@/lib/format";

type DippingDb = Parameters<typeof fetchExpectedOpeningBeforeSession>[0];

type SessionForValidation = {
  id: string;
  tankId: string;
  tenantId: string;
  openedAt: Date;
  closings: { id: string; recordedAt: Date }[];
  tank: { capacity: { toNumber: () => number } | number | null };
};

const EPS = 0.001;

export async function assertDippingCorrectionVolumes(
  db: DippingDb,
  session: SessionForValidation,
  closingId: string,
  openingLiters: number,
  closingLiters: number,
  /** INV-002: product received into the tank during this period. */
  receiptsLitres = 0,
): Promise<void> {
  if (closingLiters > openingLiters + receiptsLitres + EPS) {
    throw new DomainError(
      400,
      "closing_above_opening",
      receiptsLitres > 0
        ? `Litres left in tank (${formatLitres(closingLiters)}) cannot be more than the opening plus product received for this period (${formatLitres(openingLiters + receiptsLitres)}).`
        : `Litres left in tank (${formatLitres(closingLiters)}) cannot be more than the opening for this period (${formatLitres(openingLiters)}).`,
    );
  }

  const capacity =
    session.tank.capacity == null
      ? null
      : typeof session.tank.capacity === "number"
        ? session.tank.capacity
        : session.tank.capacity.toNumber();

  if (capacity != null && capacity > 0) {
    if (openingLiters > capacity + EPS) {
      throw new DomainError(
        400,
        "opening_exceeds_capacity",
        `Opening volume (${formatLitres(openingLiters)}) cannot exceed tank capacity (${formatLitres(capacity)}).`,
      );
    }
    if (closingLiters > capacity + EPS) {
      throw new DomainError(
        400,
        "closing_exceeds_capacity",
        `Closing volume (${formatLitres(closingLiters)}) cannot exceed tank capacity (${formatLitres(capacity)}).`,
      );
    }
  }

  const sorted = [...session.closings].sort(
    (a, b) => a.recordedAt.getTime() - b.recordedAt.getTime(),
  );
  const closingIndex = sorted.findIndex((c) => c.id === closingId);
  if (closingIndex !== 0) {
    return;
  }

  const expectedOpening = await fetchExpectedOpeningBeforeSession(db, session);
  if (expectedOpening == null) {
    return;
  }

  if (openingLiters + EPS < expectedOpening) {
    throw new DomainError(
      400,
      "opening_below_last_close",
      `Opening cannot be less than the last closing (${formatLitres(expectedOpening)}) for this tank.`,
    );
  }
}