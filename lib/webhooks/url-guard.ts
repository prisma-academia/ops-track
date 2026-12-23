import { BlockList, isIP } from "node:net";

/**
 * ARCH-014: SSRF guard for outbound webhook URLs.
 *
 * Registration (`checkEndpointUrl`): https only (plain http only outside
 * production, for local receivers), no credentials in the URL, no
 * localhost/intranet names, no private or reserved IP literals.
 * Delivery (`sender.ts`): the host is resolved again at connect time and every
 * address must be public; the socket connects to the address that was checked
 * (no DNS rebinding between the check and the request).
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [
  ["::", 128], ["::1", 128], ["64:ff9b::", 96], ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) blocked.addSubnet(net, prefix, "ipv6");

/** True for loopback, private, link-local, CGNAT, documentation, multicast and other non-public addresses. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return blocked.check(ip, "ipv4");
  if (family === 6) {
    const lower = ip.toLowerCase();
    // IPv4-mapped / compatible addresses: judge the embedded IPv4.
    const mapped = lower.match(/^::(?:ffff:)?(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return blocked.check(mapped[1]!, "ipv4");
    if (lower.startsWith("::ffff:")) return true;
    return blocked.check(lower, "ipv6");
  }
  return true;
}

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home.arpa", ".corp"];

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };

export function checkEndpointUrl(raw: string, opts: { allowHttp?: boolean } = {}): UrlCheck {
  const allowHttp = opts.allowHttp ?? process.env.NODE_ENV !== "production";
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Enter a full URL, starting with https://." };
  }
  if (url.protocol !== "https:" && !(allowHttp && url.protocol === "http:")) return { ok: false, reason: "The URL must start with https://." };
  if (url.username || url.password) return { ok: false, reason: "Remove the user name and password from the URL; requests are signed instead." };
  if (raw.length > 2000) return { ok: false, reason: "The URL is too long." };
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (!host) return { ok: false, reason: "The URL has no host." };
  if (isIP(host)) {
    if (isBlockedAddress(host)) return { ok: false, reason: "The URL points at a private or reserved address." };
    return { ok: true, url };
  }
  if (host === "localhost" || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes(".")) {
    return { ok: false, reason: "Use a public host name; local and intranet names can't be reached." };
  }
  return { ok: true, url };
}
