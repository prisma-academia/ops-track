import { describe, expect, it } from "vitest";
import { ipInCidrs, normaliseCidr } from "@/lib/net/cidr";
import { allowlistActive, consoleIpAllowed, integrationStatus, mfaRequiredFor } from "@/lib/platform/console-settings";
import { ALL_PLATFORM_PERMISSION_KEYS, PERMISSIONS } from "@/lib/auth/permissions";
import { ASSIGNABLE_STAFF_ROLES, roleForPermissions, STAFF_ROLE_INFO, staffRoleLabel } from "@/lib/auth/staff-roles";

describe("CON-001 CIDR allowlist matching", () => {
  it("normalises addresses and ranges, and rejects junk", () => {
    expect(normaliseCidr(" 203.0.113.7 ")).toBe("203.0.113.7/32");
    expect(normaliseCidr("203.0.113.0/24")).toBe("203.0.113.0/24");
    expect(normaliseCidr("2001:DB8::/32")).toBe("2001:db8::/32");
    for (const bad of ["203.0.113.0/33", "203.0.113.0/-1", "203.0.113", "example.com", "203.0.113.0/24/1", "::/129", "10.0.0.0/2x"]) {
      expect(normaliseCidr(bad), bad).toBeNull();
    }
  });

  it("matches IPv4 and IPv6 ranges; an unknown or invalid IP never matches", () => {
    const list = ["203.0.113.0/24", "198.51.100.7", "2001:db8::/32"];
    expect(ipInCidrs("203.0.113.200", list)).toBe(true);
    expect(ipInCidrs("198.51.100.7", list)).toBe(true);
    expect(ipInCidrs("198.51.100.8", list)).toBe(false);
    expect(ipInCidrs("2001:db8:5::1", list)).toBe(true);
    expect(ipInCidrs("2001:db9::1", list)).toBe(false);
    expect(ipInCidrs(null, list)).toBe(false);
    expect(ipInCidrs("not-an-ip", list)).toBe(false);
    // A host address inside a non-aligned entry still matches its /24.
    expect(ipInCidrs("203.0.113.9", ["203.0.113.5/24"])).toBe(true);
  });

  it("is off when empty, fails closed on unknown IPs, and has a server-side off switch", () => {
    const off = { mfaPolicy: "optional" as const, ipAllowlist: [] };
    const on = { mfaPolicy: "optional" as const, ipAllowlist: ["203.0.113.0/24"] };
    expect(consoleIpAllowed(off, null, {})).toBe(true);
    expect(consoleIpAllowed(on, "203.0.113.4", {})).toBe(true);
    expect(consoleIpAllowed(on, "198.51.100.1", {})).toBe(false);
    expect(consoleIpAllowed(on, null, {})).toBe(false);
    expect(allowlistActive(on, { CONSOLE_IP_ALLOWLIST_OFF: "true" })).toBe(false);
    expect(consoleIpAllowed(on, "198.51.100.1", { CONSOLE_IP_ALLOWLIST_OFF: "true" })).toBe(true);
  });
});

describe("CON-001 two-step policy", () => {
  it("applies to nobody, owners only, or everyone", () => {
    expect(mfaRequiredFor("optional", { isSuperAdmin: true })).toBe(false);
    expect(mfaRequiredFor("owners", { isSuperAdmin: true })).toBe(true);
    expect(mfaRequiredFor("owners", { isSuperAdmin: false })).toBe(false);
    expect(mfaRequiredFor("all", { isSuperAdmin: false })).toBe(true);
  });
});

describe("CON-001 staff roles", () => {
  it("only grants platform permissions, and owner holds them all", () => {
    const platform = new Set<string>(ALL_PLATFORM_PERMISSION_KEYS);
    for (const r of ASSIGNABLE_STAFF_ROLES) for (const p of STAFF_ROLE_INFO[r].permissions!) expect(platform.has(p), `${r} ${p}`).toBe(true);
    expect([...STAFF_ROLE_INFO.OWNER.permissions!].sort()).toEqual([...ALL_PLATFORM_PERMISSION_KEYS].sort());
    // Read-only and support roles can't write anything.
    for (const r of ["READ_ONLY", "SUPPORT"] as const) expect(STAFF_ROLE_INFO[r].permissions!.some((p) => p.endsWith(":write"))).toBe(false);
    // Only owners manage staff.
    for (const r of ASSIGNABLE_STAFF_ROLES.filter((x) => x !== "OWNER")) {
      expect(STAFF_ROLE_INFO[r].permissions).not.toContain(PERMISSIONS.PLATFORM_USERS_WRITE.key);
    }
  });

  it("names the role a permission set matches, else Custom", () => {
    expect(roleForPermissions([...STAFF_ROLE_INFO.BILLING.permissions!].reverse(), false)).toBe("BILLING");
    expect(roleForPermissions([PERMISSIONS.PLATFORM_TENANTS_READ.key], false)).toBe("CUSTOM");
    expect(roleForPermissions([], true)).toBe("OWNER");
    expect(staffRoleLabel("CUSTOM", true)).toBe("Owner");
    expect(staffRoleLabel("READ_ONLY")).toBe("Read-only / auditor");
  });
});

describe("CON-014 integration status", () => {
  it("reports configured or not, and never a value", () => {
    const env = { SMTP_HOST: "smtp.opstrack.test", SMTP_USER: "u", SMTP_PASS: "very-secret-pass", YUSR_SECRET_KEY: "sk_test_secret", REDIS_URL: " " };
    const rows = integrationStatus(env);
    const by = Object.fromEntries(rows.map((r) => [r.key, r.configured]));
    expect(by.smtp).toBe(true);
    expect(by.yusr).toBe(false); // webhook secret missing
    expect(by.redis).toBe(false); // blank counts as not set
    const text = JSON.stringify(rows);
    for (const v of Object.values(env)) if (v.trim().length > 1) expect(text).not.toContain(v);
  });
});
