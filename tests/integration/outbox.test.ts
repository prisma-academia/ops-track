import { describe, expect, it, vi } from "vitest";
import { enqueue } from "@/lib/outbox";
import { drainOutbox, requeueDead, type Registry } from "@/lib/outbox/relay";
import { asPlatform, prisma, uniq } from "./helpers";

const T = (iso: string) => () => new Date(iso);

describe("ARCH-005 outbox", () => {
  it("enqueue is idempotent by dedupeKey and survives inside a transaction", async () => {
    const key = uniq("k");
    const n = await asPlatform(() =>
      prisma.$transaction(async (tx) => {
        const a = await enqueue(tx, { type: "t.x", payload: { big: BigInt(5), at: new Date("2027-01-01T00:00:00Z") }, dedupeKey: key });
        const b = await enqueue(tx, { type: "t.x", payload: {}, dedupeKey: key }); // duplicate must not abort the tx
        return a + b;
      }),
    );
    expect(n).toBe(1);
    const row = await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { dedupeKey: key } }));
    expect(row.payload).toEqual({ big: "5", at: "2027-01-01T00:00:00.000Z" });
  });

  it("retries with backoff, skips subscribers that already succeeded, dead-letters, and can be re-queued", async () => {
    const type = uniq("t.retry.");
    const ok = vi.fn(async () => undefined);
    let failures = 0;
    const flaky = vi.fn(async (): Promise<void> => {
      failures++;
      throw new Error("smtp down");
    });
    const registry: Registry = { [type]: [{ name: "a", handle: ok }, { name: "b", handle: flaky }] };
    await asPlatform(() => enqueue(prisma, { type, payload: {}, availableAt: new Date("2027-01-01T00:00:00Z") }));

    // Other tests share the database: assert on this event's row, not on batch totals.
    const row = () => asPlatform(() => prisma.outboxEvent.findFirstOrThrow({ where: { type } }));
    expect((await asPlatform(() => drainOutbox(registry, { maxAttempts: 2, now: T("2027-01-01T00:00:00Z") }))).retried).toBe(1);
    expect(await row()).toMatchObject({ status: "PENDING", attempts: 1 });
    // not due yet (backoff 1 min)
    await asPlatform(() => drainOutbox(registry, { maxAttempts: 2, now: T("2027-01-01T00:00:30Z") }));
    expect((await row()).attempts).toBe(1);
    expect((await asPlatform(() => drainOutbox(registry, { maxAttempts: 2, now: T("2027-01-01T00:02:00Z") }))).dead).toBe(1);
    expect(ok).toHaveBeenCalledTimes(1); // "a" succeeded once and was not re-run
    expect(failures).toBe(2);

    const ev = await asPlatform(() => prisma.outboxEvent.findFirstOrThrow({ where: { type } }));
    expect(ev.status).toBe("DEAD");
    expect(ev.lastError).toContain("smtp down");
    expect(await asPlatform(() => requeueDead(ev.id))).toBe(true);
    flaky.mockImplementation(async () => undefined);
    const r3 = await asPlatform(() => drainOutbox(registry, { now: () => new Date() }));
    expect(r3.done).toBeGreaterThanOrEqual(1);
    expect((await asPlatform(() => prisma.outboxEvent.findUniqueOrThrow({ where: { id: ev.id } }))).status).toBe("DONE");
  });

  it("two relays never both claim the same event", async () => {
    const type = uniq("t.race.");
    const handle = vi.fn(async () => undefined);
    await asPlatform(() => enqueue(prisma, { type, payload: {} }));
    const [a, b] = await Promise.all([
      asPlatform(() => drainOutbox({ [type]: [{ name: "x", handle }] })),
      asPlatform(() => drainOutbox({ [type]: [{ name: "x", handle }] })),
    ]);
    expect(handle).toHaveBeenCalledTimes(1);
    expect(a.done + b.done).toBeGreaterThanOrEqual(1);
  });
});
