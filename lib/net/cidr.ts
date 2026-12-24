import { BlockList, isIP } from "node:net";

/**
 * CON-001: CIDR helpers for the console IP allowlist. Accepts IPv4 or IPv6,
 * with or without a prefix ("203.0.113.7" means /32). Returns the canonical
 * "address/prefix" or null when the entry is not valid.
 */
export function normaliseCidr(entry: string): string | null {
  const parts = entry.trim().split("/");
  if (parts.length > 2) return null;
  const [addr, bits] = parts;
  const family = isIP(addr);
  if (!family) return null;
  const max = family === 4 ? 32 : 128;
  if (bits !== undefined && !/^\d{1,3}$/.test(bits)) return null;
  const prefix = bits === undefined ? max : Number(bits);
  if (prefix < 0 || prefix > max) return null;
  return `${addr.toLowerCase()}/${prefix}`;
}

/** True when `ip` falls inside any entry. Invalid entries are skipped; an unknown IP never matches. */
export function ipInCidrs(ip: string | null | undefined, entries: readonly string[]): boolean {
  if (!ip) return false;
  const family = isIP(ip);
  if (!family) return false;
  const list = new BlockList();
  for (const e of entries) {
    const n = normaliseCidr(e);
    if (!n) continue;
    const [addr, prefix] = n.split("/");
    list.addSubnet(addr, Number(prefix), isIP(addr) === 4 ? "ipv4" : "ipv6");
  }
  return list.check(ip, family === 4 ? "ipv4" : "ipv6");
}
