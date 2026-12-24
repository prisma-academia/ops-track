import { prisma } from "@/lib/db/client";
import type { Prisma } from "@/lib/generated/prisma/client";

/**
 * ARCH-005: transactional outbox.
 *
 * Producers call `enqueue(tx, …)` inside the transaction that makes the
 * business change, so the event exists if and only if the change committed.
 * `dedupeKey` makes enqueueing idempotent (createMany + skipDuplicates: a
 * duplicate never aborts the surrounding Postgres transaction).
 */
type Db = Pick<typeof prisma, "outboxEvent">;

export type OutboxInput = {
  type: string;
  payload: unknown;
  tenantId?: string | null;
  aggregateType?: string;
  aggregateId?: string;
  dedupeKey?: string;
  availableAt?: Date;
};

/** JSON-safe copy: BigInt → string, Date → ISO string. */
export function toJsonPayload(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v))) as Prisma.InputJsonValue;
}

export async function enqueue(db: Db, input: OutboxInput | OutboxInput[]): Promise<number> {
  const items = Array.isArray(input) ? input : [input];
  if (!items.length) return 0;
  const r = await db.outboxEvent.createMany({
    data: items.map((i) => ({
      type: i.type,
      payload: toJsonPayload(i.payload),
      tenantId: i.tenantId ?? null,
      aggregateType: i.aggregateType ?? null,
      aggregateId: i.aggregateId ?? null,
      dedupeKey: i.dedupeKey ?? null,
      ...(i.availableAt ? { availableAt: i.availableAt } : {}),
    })),
    skipDuplicates: true,
  });
  return r.count;
}
