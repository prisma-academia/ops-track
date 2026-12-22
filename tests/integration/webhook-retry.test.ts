import { describe, expect, it } from "vitest";
import { MAX_WEBHOOK_ATTEMPTS, retryPendingWebhooks, webhookRetryDue } from "@/lib/billing/webhook-retry";
import { yusrModeFromEnv } from "@/lib/payments/yusr/webhook";
import { asPlatform, prisma, uniq } from "./helpers";

const NOW = new Date("2026-12-22T12:00:00Z");
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);

async function storeEvent(receivedAt: Date, attempts = 0) {
  return asPlatform(() =>
    prisma.webhookEvent.create({
      data: {
        provider: "yusr",
        eventId: uniq("evt"),
        type: "transaction.updated",
        payload: { id: "x", type: "transaction.updated", data: { transaction: { id: uniq("txn"), reference: uniq("ref"), status: "success", currency: "NGN", amount: 100 } } },
        receivedAt,
        attempts,
      },
    }),
  );
}

describe("ARCH-013 webhook retry sweep", () => {
  it("backs off exponentially and stops after the attempt limit", () => {
    expect(webhookRetryDue({ receivedAt: minsAgo(1), attempts: 0 }, NOW)).toBe(false);
    expect(webhookRetryDue({ receivedAt: minsAgo(3), attempts: 0 }, NOW)).toBe(true);
    expect(webhookRetryDue({ receivedAt: minsAgo(7), attempts: 2 }, NOW)).toBe(false);
    expect(webhookRetryDue({ receivedAt: minsAgo(9), attempts: 2 }, NOW)).toBe(true);
    expect(webhookRetryDue({ receivedAt: minsAgo(100_000), attempts: MAX_WEBHOOK_ATTEMPTS }, NOW)).toBe(false);
  });

  it("re-runs due events through the real processor and records failures", async () => {
    await asPlatform(() => prisma.webhookEvent.updateMany({ where: { processedAt: null }, data: { processedAt: NOW } }));
    const due = await storeEvent(minsAgo(5));
    const tooSoon = await storeEvent(minsAgo(1));

    // Real processor: an unknown reference is acknowledged and marked processed.
    const r = await asPlatform(() => retryPendingWebhooks(NOW));
    expect(r).toMatchObject({ processed: 1, failed: 0 });
    const after = await asPlatform(() => prisma.webhookEvent.findUnique({ where: { id: due.id } }));
    expect(after?.processedAt).not.toBeNull();
    const untouched = await asPlatform(() => prisma.webhookEvent.findUnique({ where: { id: tooSoon.id } }));
    expect(untouched?.processedAt).toBeNull();

    // A failing processor increments attempts and keeps the error.
    const flaky = await storeEvent(minsAgo(600), MAX_WEBHOOK_ATTEMPTS - 1);
    const f = await asPlatform(() => retryPendingWebhooks(NOW, async () => { throw new Error("db down"); }));
    expect(f).toMatchObject({ failed: 1, gaveUp: 1 });
    const failed = await asPlatform(() => prisma.webhookEvent.findUnique({ where: { id: flaky.id } }));
    expect(failed).toMatchObject({ attempts: MAX_WEBHOOK_ATTEMPTS, lastError: "db down", processedAt: null });
  });

  it("derives the Yusr mode from the key", () => {
    expect(yusrModeFromEnv("sk_live_abc")).toBe("live");
    expect(yusrModeFromEnv("sk_test_abc")).toBe("test");
    expect(yusrModeFromEnv(undefined)).toBeUndefined();
  });
});
