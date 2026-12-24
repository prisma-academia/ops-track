import { YusrClient, type YusrTransaction } from "@/lib/payments/yusr/client";

/** In-memory Yusr API: enough of POST/GET/cancel /v1/transactions for billing tests. */
export function fakeYusr() {
  const txns = new Map<string, YusrTransaction>();
  const byRef = new Map<string, string>();
  let seq = 0;
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const impl = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    if (init.method === "POST" && path === "/v1/transactions") {
      const b = JSON.parse(String(init.body));
      const existing = byRef.get(b.reference);
      if (existing) return json(409, { error: { code: "duplicate_reference" }, transaction: txns.get(existing) });
      const id = `txn_fake_${++seq}`;
      const expires = new Date(Date.now() + (b.expires_in ?? 1800) * 1000).toISOString();
      const t = {
        id,
        object: "transaction",
        mode: "test",
        status: "pending",
        amount: b.amount,
        amount_received: 0,
        fee: 0,
        fee_bearer: "merchant",
        net_amount: b.amount,
        currency: "NGN",
        reference: b.reference,
        customer: b.customer,
        payment: { account_number: "9912345678", bank_name: "Partner Bank", account_name: "OPSTRACK / YUSR", amount: b.amount, expires_at: expires },
        metadata: b.metadata,
        checkout_url: `https://checkout.yusr.test/${id}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        paid_at: null,
        expires_at: expires,
      } as YusrTransaction;
      txns.set(id, t);
      byRef.set(b.reference, id);
      return json(200, t);
    }
    const m = path.match(/^\/v1\/transactions\/([^/]+)(\/cancel)?$/);
    if (m) {
      const t = txns.get(m[1]);
      if (!t) return json(404, { error: { code: "not_found" } });
      if (m[2]) t.status = "cancelled";
      return json(200, t);
    }
    return json(404, { error: { code: "not_found" } });
  }) as unknown as typeof fetch;
  const client = new YusrClient({ secretKey: "sk_test_fake", baseUrl: "https://api.yusr.test", fetch: impl, sleep: async () => {} });
  return { client, txns, byRef };
}
