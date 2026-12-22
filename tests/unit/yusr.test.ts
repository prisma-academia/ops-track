import { describe, expect, it } from "vitest";
import { verifyYusrWebhook } from "@/lib/payments/yusr/webhook";
import { YusrClient, YusrError } from "@/lib/payments/yusr/client";

// Official test vector, docs.yusr.ng/webhooks#test-vector
const SECRET = "whsec_test_4eC39HqLyjWDarjtT1zdp7dc";
const TS = "1791295200";
const BODY = '{"id":"evt_01JA9QC0000000000000000000","type":"transaction.paid"}';
const SIG = "v1=9003c2c97f1b7c57a1257471cb2567d2a769bb0e2edce25a6f92535d903c3dce";
const NOW = 1791295200;

describe("BIL-001 Yusr webhook verifier (official test vector)", () => {
  it("accepts the vector", () => {
    expect(verifyYusrWebhook(BODY, SIG, TS, SECRET, 300, NOW)).toBe(true);
    expect(verifyYusrWebhook(Buffer.from(BODY), SIG, TS, SECRET, 300, NOW)).toBe(true);
  });
  it("rejects a one-byte body change", () => {
    expect(verifyYusrWebhook(BODY.replace("paid", "paie"), SIG, TS, SECRET, 300, NOW)).toBe(false);
  });
  it("rejects a different secret", () => {
    expect(verifyYusrWebhook(BODY, SIG, TS, SECRET + "x", 300, NOW)).toBe(false);
  });
  it("rejects when now is more than 300 s after the timestamp", () => {
    expect(verifyYusrWebhook(BODY, SIG, TS, SECRET, 300, NOW + 301)).toBe(false);
    expect(verifyYusrWebhook(BODY, SIG, TS, SECRET, 300, NOW + 300)).toBe(true);
  });
  it("accepts any matching value among several and ignores junk", () => {
    expect(verifyYusrWebhook(BODY, `v0=abc, v1=deadbeef, ${SIG}`, TS, SECRET, 300, NOW)).toBe(true);
    expect(verifyYusrWebhook(BODY, "v1=zz", TS, SECRET, 300, NOW)).toBe(false);
    expect(verifyYusrWebhook(BODY, SIG, "12a", SECRET, 300, NOW)).toBe(false);
  });
});

function fakeFetch(responses: Array<{ status: number; body: unknown; headers?: Record<string, string> }>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = responses.shift()!;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: r.headers });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const txn = { id: "txn_1", object: "transaction", status: "pending", amount: 100000, reference: "inv_1_1" };
const input = { amount: 100000, reference: "inv_1_1", customer: { name: "Acme", email: "billing@acme.ng" } };

describe("BIL-001 Yusr client", () => {
  it("retries 429/5xx with the same idempotency key and the same body bytes", async () => {
    const f = fakeFetch([
      { status: 429, body: { error: { code: "rate_limited" } }, headers: { "retry-after": "0" } },
      { status: 502, body: { error: { code: "bad_gateway" } } },
      { status: 200, body: txn },
    ]);
    const c = new YusrClient({ secretKey: "sk_test_x", fetch: f.impl, sleep: async () => {} });
    await expect(c.createTransaction(input, "inv_1_1")).resolves.toMatchObject({ id: "txn_1" });
    expect(f.calls).toHaveLength(3);
    const keys = f.calls.map((c) => (c.init.headers as Record<string, string>)["idempotency-key"]);
    expect(new Set(keys)).toEqual(new Set(["inv_1_1"]));
    expect(new Set(f.calls.map((c) => c.init.body))).toHaveProperty("size", 1);
  });

  it("does not retry 4xx and exposes the stable error code", async () => {
    const f = fakeFetch([{ status: 400, body: { error: { code: "invalid_request", message: "bad", request_id: "req_1", param: "amount" } } }]);
    const c = new YusrClient({ secretKey: "sk_test_x", fetch: f.impl, sleep: async () => {} });
    await expect(c.retrieveTransaction("txn_1")).rejects.toMatchObject({ code: "invalid_request", requestId: "req_1", status: 400 });
    expect(f.calls).toHaveLength(1);
  });

  it("recovers the existing transaction on duplicate_reference", async () => {
    const f = fakeFetch([{ status: 409, body: { error: { code: "duplicate_reference" }, transaction: txn } }]);
    const c = new YusrClient({ secretKey: "sk_test_x", fetch: f.impl, sleep: async () => {} });
    await expect(c.createOrGetTransaction(input, "inv_1_1")).resolves.toMatchObject({ id: "txn_1" });
  });

  it("validates kobo integers, references and expiry before calling the API", async () => {
    const f = fakeFetch([]);
    const c = new YusrClient({ secretKey: "sk_test_x", fetch: f.impl, sleep: async () => {} });
    await expect(c.createTransaction({ ...input, amount: 1000.5 }, "k")).rejects.toBeInstanceOf(YusrError);
    await expect(c.createTransaction({ ...input, reference: "bad ref!" }, "k")).rejects.toBeInstanceOf(YusrError);
    await expect(c.createTransaction({ ...input, expires_in: 60 }, "k")).rejects.toBeInstanceOf(YusrError);
    expect(f.calls).toHaveLength(0);
  });

  it("derives the mode from the key", () => {
    expect(new YusrClient({ secretKey: "sk_live_abc" }).mode).toBe("live");
    expect(new YusrClient({ secretKey: "sk_test_abc" }).mode).toBe("test");
  });
});
