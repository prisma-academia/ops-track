import dns from "node:dns";
import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { checkEndpointUrl, isBlockedAddress } from "./url-guard";

/**
 * ARCH-014: one signed POST to a webhook endpoint. No redirects are followed
 * (a 3xx is a failure), the connection only goes to a public address checked
 * at connect time, the whole exchange is capped by `timeoutMs`, and at most
 * RESPONSE_LIMIT bytes of the answer are kept for the delivery log.
 */
export const RESPONSE_LIMIT = 2048;

export type SendResult = { ok: boolean; statusCode: number | null; durationMs: number; responseBody: string | null; error: string | null };

class BlockedAddressError extends Error {}

const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    const list = (addresses as dns.LookupAddress[]) ?? [];
    if (!list.length) return callback(new Error(`No address for ${hostname}`), "", 0);
    const bad = list.find((a) => isBlockedAddress(a.address));
    if (bad) return callback(new BlockedAddressError(`${hostname} resolves to a private or reserved address`), "", 0);
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: dns.LookupAddress[]) => void)(null, list);
    const first = list[0]!;
    callback(null, first.address, first.family);
  });
};

export function postSigned(rawUrl: string, body: string, headers: Record<string, string>, opts: { timeoutMs?: number } = {}): Promise<SendResult> {
  const timeoutMs = opts.timeoutMs ?? 10_000;
  const started = Date.now();
  const done = (r: Omit<SendResult, "durationMs">): SendResult => ({ ...r, durationMs: Date.now() - started });

  const check = checkEndpointUrl(rawUrl);
  if (!check.ok) return Promise.resolve(done({ ok: false, statusCode: null, responseBody: null, error: check.reason }));
  const url = check.url;
  const lib = url.protocol === "https:" ? https : http;

  return new Promise<SendResult>((resolve) => {
    let settled = false;
    const finish = (r: Omit<SendResult, "durationMs">) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(done(r));
    };
    const req = lib.request(
      url,
      {
        method: "POST",
        lookup: guardedLookup,
        headers: { ...headers, "content-type": "application/json", "content-length": String(Buffer.byteLength(body, "utf8")) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("data", (c: Buffer) => {
          if (size >= RESPONSE_LIMIT) return;
          chunks.push(c);
          size += c.length;
          if (size >= RESPONSE_LIMIT) res.destroy();
        });
        const end = () => {
          const status = res.statusCode ?? 0;
          const text = Buffer.concat(chunks).subarray(0, RESPONSE_LIMIT).toString("utf8");
          const ok = status >= 200 && status < 300;
          finish({ ok, statusCode: status, responseBody: text || null, error: ok ? null : status >= 300 && status < 400 ? `Redirect (${status}) not followed` : `HTTP ${status}` });
        };
        res.on("end", end);
        res.on("close", end);
        res.on("error", end);
      },
    );
    const timer = setTimeout(() => {
      req.destroy(new Error(`Timed out after ${timeoutMs} ms`));
    }, timeoutMs);
    req.on("error", (err) => finish({ ok: false, statusCode: null, responseBody: null, error: String(err?.message ?? err).slice(0, 500) }));
    req.end(body);
  });
}
