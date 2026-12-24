import { isIP } from "node:net";

/**
 * SEC-018: client IP behind trusted proxies.
 *
 * Each trusted proxy (Traefik on Dokploy; plus Cloudflare if it is put in
 * front) appends the address it received the request from to
 * X-Forwarded-For. Entries to the left of those are supplied by the client
 * and can be forged, so we take the entry `hops` positions from the right.
 * TRUSTED_PROXY_HOPS=1 for Traefik only, 2 for Cloudflare → Traefik.
 */
export function clientIpFrom(headers: Headers, hops = trustedHops()): string | null {
  const xff = headers.get("x-forwarded-for");
  if (xff) {
    const parts = xff.split(",").map((p) => p.trim()).filter(Boolean);
    const candidate = parts[Math.max(0, parts.length - Math.max(1, hops))];
    const ip = normalise(candidate);
    if (ip) return ip;
  }
  return normalise(headers.get("x-real-ip"));
}

function trustedHops(): number {
  const n = Number(process.env.TRUSTED_PROXY_HOPS ?? 1);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
}

function normalise(value: string | null | undefined): string | null {
  if (!value) return null;
  let v = value.trim();
  // "[::1]:1234" or "1.2.3.4:5678"
  if (v.startsWith("[")) v = v.slice(1, v.indexOf("]") > 0 ? v.indexOf("]") : undefined);
  if (v.toLowerCase().startsWith("::ffff:") && isIP(v.slice(7)) === 4) return v.slice(7);
  // "1.2.3.4:5678" (IPv4 with port; IPv6 has no dots unless mapped, handled above)
  if (v.includes(".") && v.split(":").length === 2) v = v.slice(0, v.lastIndexOf(":"));
  return isIP(v) ? v : null;
}
