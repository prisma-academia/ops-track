import { afterEach, describe, expect, it, vi } from "vitest";
import { apiGet, apiPost, PLAN_LIMIT_EVENT } from "@/lib/client/api";

type Call = { url: string; init: RequestInit };
function mockFetch(responses: Array<Response | Error | (() => Promise<Response>)>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    if (url === "/api/auth/csrf") return Response.json({ data: { csrfToken: "tok" }, error: null });
    calls.push({ url, init });
    const next = responses.shift();
    if (!next) throw new Error("no more responses");
    if (next instanceof Error) throw next;
    return typeof next === "function" ? next() : next;
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}
const html = (status: number) => new Response("<html>Bad gateway</html>", { status, headers: { "content-type": "text/html" } });
const header = (c: Call, name: string) => (c.init.headers as Record<string, string>)[name];

afterEach(() => vi.unstubAllGlobals());

describe("UX-006 API client never throws", () => {
  it("turns a network failure into an error instead of a rejected promise", async () => {
    mockFetch([new TypeError("Failed to fetch")]);
    const r = await apiPost("/api/x", {});
    expect(r).toEqual({ data: null, error: expect.objectContaining({ code: "network_error" }) });
  });

  it("turns an HTML gateway page into a typed error with status and request id", async () => {
    mockFetch([new Response("<html/>", { status: 502, headers: { "x-request-id": "rid-1" } })]);
    const r = await apiPost("/api/x", {});
    expect(r.error).toMatchObject({ code: "http_502", status: 502, requestId: "rid-1" });
  });

  it("adds status and request id to an API error envelope", async () => {
    mockFetch([Response.json({ data: null, error: { code: "insufficient_balance", message: "Low" } }, { status: 409, headers: { "x-request-id": "rid-2" } })]);
    const r = await apiPost("/api/x", {});
    expect(r.error).toEqual({ code: "insufficient_balance", message: "Low", status: 409, requestId: "rid-2" });
  });

  it("times out", async () => {
    vi.useFakeTimers();
    mockFetch([
      () =>
        new Promise<Response>((_, reject) => {
          // fetch rejects when its signal aborts
          setTimeout(() => reject(new DOMException("aborted", "AbortError")), 50);
        }),
    ]);
    const p = apiPost("/api/x", {}, { timeoutMs: 10 });
    await vi.advanceTimersByTimeAsync(60);
    const r = await p;
    vi.useRealTimers();
    expect(r.error?.code).toBe("timeout");
  });
});

describe("UX-006 retries and idempotency keys", () => {
  it("sends an Idempotency-Key on POST and the same key on every retry", async () => {
    const calls = mockFetch([html(503), Response.json({ data: { ok: 1 }, error: null })]);
    const r = await apiPost("/api/x", { a: 1 }, { retries: 1 });
    expect(r.data).toEqual({ ok: 1 });
    expect(calls).toHaveLength(2);
    expect(header(calls[0], "Idempotency-Key")).toBeTruthy();
    expect(header(calls[0], "Idempotency-Key")).toBe(header(calls[1], "Idempotency-Key"));
  });

  it("does not retry a POST unless asked", async () => {
    const calls = mockFetch([html(503)]);
    const r = await apiPost("/api/x", {});
    expect(calls).toHaveLength(1);
    expect(r.error?.status).toBe(503);
  });

  it("retries GETs on transient failures", async () => {
    const calls = mockFetch([new TypeError("offline"), html(504), Response.json({ data: [1], error: null })]);
    const r = await apiGet<number[]>("/api/x");
    expect(r.data).toEqual([1]);
    expect(calls).toHaveLength(3);
    expect(header(calls[0], "Idempotency-Key")).toBeUndefined();
  });

  it("refreshes a stale CSRF token once", async () => {
    const calls = mockFetch([
      Response.json({ data: null, error: { code: "csrf", message: "CSRF verification failed." } }, { status: 403 }),
      Response.json({ data: { ok: true }, error: null }),
    ]);
    const r = await apiPost("/api/x", {});
    expect(r.data).toEqual({ ok: true });
    expect(calls).toHaveLength(2);
  });
});

describe("SS-005 plan limit prompt", () => {
  it("announces plan_limit_reached so the layout can offer an upgrade", async () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const seen: string[] = [];
    target.addEventListener(PLAN_LIMIT_EVENT, (e) => seen.push((e as CustomEvent<{ message: string }>).detail.message));
    mockFetch([
      Response.json({ data: null, error: { code: "plan_limit_reached", message: "Your plan includes 1 stations and 1 are in use." } }, { status: 402 }),
      Response.json({ data: null, error: { code: "invalid_input", message: "Nope." } }, { status: 400 }),
    ]);

    const res = await apiPost("/api/tenant/stations", { name: "Two" });
    expect(res.error).toMatchObject({ code: "plan_limit_reached", status: 402 });
    await apiPost("/api/tenant/stations", { name: "Three" });
    expect(seen).toEqual(["Your plan includes 1 stations and 1 are in use."]);
  });
});
