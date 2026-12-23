import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// The real platform guard, with the request (host, client IP) and session faked.
const req = { ip: "203.0.113.10", userId: "" };
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "admin.opstrack.test", "x-forwarded-for": req.ip }),
  cookies: async () => ({ get: () => undefined }),
}));
vi.mock("@/lib/auth/context", async (orig) => ({ ...(await orig<typeof import("@/lib/auth/context")>()), resolveHost: () => ({ mode: "platform" }) }));
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  readSessionToken: async () => "token",
  getSession: async () => ({ id: "s", userId: req.userId, userType: "PLATFORM", scope: "FULL", tenantId: null, mfaAt: null }),
}));

import { requirePlatformActor } from "@/lib/auth/guards";
import { PERMISSIONS, type PlatformActor } from "@/lib/auth/permissions";
import { assignStaffRole } from "@/lib/auth/staff-role-assign";
import { STAFF_ROLE_INFO } from "@/lib/auth/staff-roles";
import { clearConsoleSecurityCache, getLegalDocuments, publishLegalVersion, setConsoleSecurity } from "@/lib/platform/console-settings";
import { asPlatform, prisma, uniq } from "./helpers";

const created: string[] = [];
const newStaff = (data: { isSuperAdmin?: boolean; permissions?: string[]; mfa?: boolean } = {}) =>
  asPlatform(async () => {
    const u = await prisma.platformUser.create({
      data: {
        email: `${uniq("staff")}@example.com`,
        passwordHash: "x",
        mustChangePassword: false,
        isSuperAdmin: data.isSuperAdmin ?? false,
        staffRole: data.isSuperAdmin ? "OWNER" : "CUSTOM",
        permissions: data.permissions ?? [],
        mfaEnabledAt: data.mfa ? new Date() : null,
      },
    });
    created.push(u.id);
    return u;
  });
// Other suites count active super admins: leave none behind.
afterAll(() => asPlatform(() => prisma.platformUser.deleteMany({ where: { id: { in: created } } })));
const actorOf = (u: { id: string; isSuperAdmin: boolean; permissions: string[] }): PlatformActor => ({ kind: "platform", userId: u.id, isSuperAdmin: u.isSuperAdmin, permissions: new Set(u.permissions) });
const resetSecurity = () => asPlatform(() => prisma.platformSetting.deleteMany({ where: { key: { in: ["console.security", "legal.documents"] } } }));

describe("CON-001 console access policy", () => {
  beforeEach(async () => {
    await resetSecurity();
    clearConsoleSecurityCache();
    req.ip = "203.0.113.10";
  });
  afterAll(async () => {
    await resetSecurity();
    clearConsoleSecurityCache();
  });

  it("is off by default: any network, no two-step requirement", async () => {
    const owner = await newStaff({ isSuperAdmin: true });
    req.userId = owner.id;
    req.ip = "198.51.100.99";
    await expect(requirePlatformActor()).resolves.toMatchObject({ userId: owner.id, isSuperAdmin: true });
  });

  it("enforces the IP allowlist on CIDR ranges, and won't save a list that shuts out the saver", async () => {
    const owner = await newStaff({ isSuperAdmin: true, mfa: true });
    req.userId = owner.id;
    const saver = { userId: owner.id, isSuperAdmin: true, mfaOn: true };

    await expect(asPlatform(() => setConsoleSecurity({ mfaPolicy: "optional", ipAllowlist: ["198.51.100.0/24"] }, { ...saver, ip: "203.0.113.10" }))).rejects.toMatchObject({ code: "allowlist_excludes_you" });
    await expect(asPlatform(() => setConsoleSecurity({ mfaPolicy: "optional", ipAllowlist: ["203.0.113.0/33"] }, { ...saver, ip: "203.0.113.10" }))).rejects.toMatchObject({ code: "invalid_cidr" });
    const { after } = await asPlatform(() => setConsoleSecurity({ mfaPolicy: "optional", ipAllowlist: ["203.0.113.0/24", "203.0.113.0/24 ", "2001:db8::/32"] }, { ...saver, ip: "203.0.113.10" }));
    expect(after.ipAllowlist).toEqual(["203.0.113.0/24", "2001:db8::/32"]);

    req.ip = "203.0.113.77";
    await expect(requirePlatformActor()).resolves.toMatchObject({ userId: owner.id });
    req.ip = "198.51.100.5";
    await expect(requirePlatformActor()).rejects.toMatchObject({ status: 403, code: "ip_not_allowed" });
  });

  it("sends staff the two-step policy applies to to enrolment, and keeps the owner from locking themselves in", async () => {
    const owner = await newStaff({ isSuperAdmin: true });
    const billing = await newStaff({ permissions: [...STAFF_ROLE_INFO.BILLING.permissions!] });
    const enrolled = await newStaff({ permissions: [PERMISSIONS.PLATFORM_TENANTS_READ.key], mfa: true });

    // The owner has not set it up, so they can't require it yet.
    await expect(asPlatform(() => setConsoleSecurity({ mfaPolicy: "owners", ipAllowlist: [] }, { userId: owner.id, isSuperAdmin: true, mfaOn: false, ip: req.ip }))).rejects.toMatchObject({ code: "enrol_mfa_first" });

    await asPlatform(() => prisma.platformUser.update({ where: { id: owner.id }, data: { mfaEnabledAt: new Date() } }));
    await asPlatform(() => setConsoleSecurity({ mfaPolicy: "all", ipAllowlist: [] }, { userId: owner.id, isSuperAdmin: true, mfaOn: true, ip: req.ip }));

    req.userId = billing.id;
    await expect(requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key)).rejects.toMatchObject({ status: 403, code: "mfa_enrolment_required" });
    // The enrolment routes still work for them.
    await expect(requirePlatformActor(undefined, { allowMfaEnrolment: true })).resolves.toMatchObject({ userId: billing.id });
    req.userId = enrolled.id;
    await expect(requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_READ.key)).resolves.toMatchObject({ userId: enrolled.id });
  });
});

describe("CON-001 staff roles", () => {
  it("copies the role's permissions, which the guard then enforces", async () => {
    const owner = await newStaff({ isSuperAdmin: true });
    const staff = await newStaff({ permissions: [PERMISSIONS.PLATFORM_TENANTS_READ.key, PERMISSIONS.PLATFORM_TENANTS_WRITE.key] });

    const { after } = await asPlatform(() => assignStaffRole(actorOf(owner), staff.id, "READ_ONLY"));
    expect(after.staffRole).toBe("READ_ONLY");
    expect([...after.permissions].sort()).toEqual([...STAFF_ROLE_INFO.READ_ONLY.permissions!].sort());

    req.userId = staff.id;
    await expect(requirePlatformActor(PERMISSIONS.PLATFORM_BILLING_READ.key)).resolves.toBeTruthy();
    await expect(requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key)).rejects.toMatchObject({ status: 403 });
  });

  it("only an owner makes an owner, and nobody changes their own role", async () => {
    const opsAdmin = await newStaff({ permissions: [...STAFF_ROLE_INFO.OPS_ADMIN.permissions!, PERMISSIONS.PLATFORM_USERS_WRITE.key] });
    const target = await newStaff({ permissions: [PERMISSIONS.PLATFORM_TENANTS_READ.key] });
    await expect(asPlatform(() => assignStaffRole(actorOf(opsAdmin), target.id, "OWNER"))).rejects.toMatchObject({ code: "target_protected" });
    // A non-owner can hand out a role whose permissions they hold, not more.
    await expect(asPlatform(() => assignStaffRole(actorOf(opsAdmin), target.id, "SUPPORT"))).resolves.toBeTruthy();
    await expect(asPlatform(() => assignStaffRole(actorOf(opsAdmin), target.id, "BILLING"))).rejects.toMatchObject({ code: "grant_exceeds_own" });

    // Owners can demote another owner, never themselves (so an owner always remains).
    const owner = await newStaff({ isSuperAdmin: true });
    const second = await newStaff({ isSuperAdmin: true });
    const { after } = await asPlatform(() => assignStaffRole(actorOf(owner), second.id, "BILLING"));
    expect(after).toMatchObject({ staffRole: "BILLING", isSuperAdmin: false });
    await expect(asPlatform(() => assignStaffRole(actorOf(owner), owner.id, "READ_ONLY"))).rejects.toMatchObject({ code: "self_grant" });
  });
});

describe("CON-014 legal document versions", () => {
  it("adds versions newest first and refuses a repeat", async () => {
    await resetSecurity();
    const by = uniq("p");
    await asPlatform(() => publishLegalVersion({ document: "terms", version: "2026-01", effectiveFrom: "2026-01-01" }, by));
    await asPlatform(() => publishLegalVersion({ document: "terms", version: "2027-01", effectiveFrom: "2027-01-01", url: "https://opstrack.test/terms" }, by));
    await expect(asPlatform(() => publishLegalVersion({ document: "terms", version: "2027-01", effectiveFrom: "2027-02-01" }, by))).rejects.toMatchObject({ code: "legal_version_exists" });
    const docs = await asPlatform(() => getLegalDocuments());
    expect(docs.terms.map((v) => v.version)).toEqual(["2027-01", "2026-01"]);
    expect(docs.privacy).toEqual([]);
  });
});
