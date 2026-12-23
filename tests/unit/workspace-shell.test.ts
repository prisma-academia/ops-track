import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";
import { sessionCookieNames } from "@/lib/auth/session-token";
import { canonicalHref, workspaceRedirect, workspaceRewrite } from "@/lib/workspace/routes";
import { hrefWithScope, parseScope, parseScopeParam, validateScope } from "@/lib/workspace/scope";
import { lensForPath } from "@/lib/workspace/lens";
import { buildLenses, type NavAccess } from "@/lib/workspace/nav";
import { PERMISSIONS } from "@/lib/auth/permissions";

describe("UX-003 route map", () => {
  it.each([
    ["/admin/orders", "/admin/fleet/orders", true],
    ["/admin/orders/42/edit", "/admin/fleet/orders/42/edit", true],
    ["/admin", "/admin/fleet", false],
    ["/admin/settings", "/admin/workspace/settings", true],
    ["/admin/settings/edit", "/admin/workspace/settings/edit", true],
    ["/admin/station/today", "/admin/command/today", true],
    ["/admin/station/clients/invoices/9", "/admin/finance/invoices/9", true],
    ["/admin/ledger/deliveries", "/admin/finance/ledger/deliveries", true],
    // UX-003 follow-up: Billing and AI moved under (workspace); Activity and Notifications merged.
    ["/admin/billing", "/admin/workspace/billing", true],
    ["/admin/ai", "/admin/workspace/ai", true],
    ["/admin/activity", "/admin/workspace/activity?module=FLEET", true],
    ["/admin/fleet/notifications", "/admin/workspace/notifications?module=FLEET", true],
    ["/admin/station/activity", "/admin/workspace/activity?module=STATION", true],
  ])("redirects %s to %s", (from, to, permanent) => {
    expect(workspaceRedirect(from)).toEqual({ location: to, permanent });
  });

  it.each(["/admin/station", "/admin/station/clients", "/admin/station/clients/7", "/admin/fleet/orders", "/admin/auth/login", "/admin/ordersx"])(
    "leaves %s alone",
    (path) => {
      expect(workspaceRedirect(path)).toBeNull();
    },
  );

  it("serves new URLs from today's pages, and every redirect target resolves without looping", () => {
    expect(workspaceRewrite("/admin/fleet")).toBe("/admin");
    expect(workspaceRewrite("/admin/fleet/orders/42")).toBe("/admin/orders/42");
    expect(workspaceRewrite("/admin/command/approvals")).toBe("/admin/station/day-review");
    expect(workspaceRewrite("/admin/workspace/settings")).toBeNull(); // a real page
    // UX-004: the Command pages are real routes under (workspace), for every tenant.
    for (const real of ["/admin/command/today", "/admin/command/center", "/admin/command/exceptions"]) {
      expect(workspaceRewrite(real)).toBeNull();
      expect(workspaceRedirect(real)).toBeNull();
    }
    for (const old of ["/admin/orders", "/admin/station/month-end"]) {
      const target = workspaceRedirect(old)!.location;
      expect(workspaceRedirect(target)).toBeNull();
      expect(workspaceRewrite(target)).toBe(old);
    }
  });

  it("canonicalises hrefs with a query", () => {
    expect(canonicalHref("/admin/settings?tab=policies")).toBe("/admin/workspace/settings?tab=policies");
    expect(canonicalHref("/users")).toBe("/users");
    // A target with its own query keeps it; the original query is added.
    expect(canonicalHref("/admin/station/activity?page=2#top")).toBe("/admin/workspace/activity?module=STATION&page=2#top");
    expect(canonicalHref("/admin/activity?module=STATION")).toBe("/admin/workspace/activity?module=FLEET");
  });
});

describe("UX-003 scope", () => {
  it("parses only well-formed scopes from the URL", () => {
    expect(parseScopeParam("station:abc_1")).toEqual({ kind: "station", id: "abc_1" });
    expect(parseScopeParam("org:o-1")).toEqual({ kind: "org", id: "o-1" });
    expect(parseScopeParam("all")).toEqual({ kind: "all" });
    expect(parseScopeParam("abc")).toBeNull(); // bare ids only from the legacy cookie
    expect(parseScopeParam("station:<script>")).toBeNull();
    expect(parseScopeParam("tenant:x")).toBeNull();
    expect(parseScope("abc")).toEqual({ kind: "id", id: "abc" });
  });

  const ctx = {
    stations: [
      { id: "s1", organizationId: "o1" },
      { id: "s2", organizationId: "o2" },
    ],
    orgs: [{ id: "o1" }, { id: "o2" }],
    lockedOrgId: null,
    hasAssignedStations: false,
  };

  it("keeps an allowed scope and drops one the person may not see", () => {
    expect(validateScope({ kind: "station", id: "s2" }, ctx)).toEqual({ kind: "station", id: "s2" });
    expect(validateScope({ kind: "station", id: "other-tenant" }, ctx)).toEqual({ kind: "all" });
    expect(validateScope({ kind: "id", id: "o1" }, ctx)).toEqual({ kind: "org", id: "o1" });
    expect(validateScope({ kind: "org", id: "o2" }, { ...ctx, lockedOrgId: "o1" })).toEqual({ kind: "all" });
    expect(validateScope({ kind: "station", id: "s2" }, { ...ctx, lockedOrgId: "o1" })).toEqual({ kind: "all" });
    expect(validateScope(null, { ...ctx, hasAssignedStations: true })).toEqual({ kind: "station", id: "s1" });
  });

  it("builds the chip URL, keeping filters and dropping the page number", () => {
    expect(hrefWithScope("/admin/station/expenses", "?status=open&page=3", { kind: "org", id: "o1" })).toBe(
      "/admin/station/expenses?status=open&scope=org%3Ao1",
    );
  });
});

describe("UX-003 lenses", () => {
  const base: NavAccess = {
    isOwner: false,
    permissions: new Set<string>(),
    fleetPermissions: new Set<string>(),
    hasFleet: false,
    hasStation: true,
    enabledFeatures: ["operations", "stations", "users", "roles", "station"],
    flags: { billing: false, ai: false },
  };

  it("a station-only owner gets Command, Station, Finance and Workspace (with Settings), no Fleet", () => {
    const lenses = buildLenses({ ...base, isOwner: true });
    expect(lenses.map((l) => l.id)).toEqual(["command", "station", "finance", "workspace"]);
    const workspace = lenses.find((l) => l.id === "workspace")!;
    expect(JSON.stringify(workspace.items)).toContain("/admin/workspace/settings");
    // Only the station half of each pair is visible, so it gets the short title.
    expect(JSON.stringify(workspace.items)).toContain('"title":"Users"');
  });

  it("fleet items check fleet grants only", () => {
    const access = {
      ...base,
      hasFleet: true,
      hasStation: false,
      permissions: new Set([PERMISSIONS.TENANT_USERS_READ.key, PERMISSIONS.TENANT_FLEET_ORDERS_READ.key]),
      fleetPermissions: new Set([PERMISSIONS.TENANT_FLEET_ORDERS_READ.key]),
    };
    const lenses = buildLenses(access);
    // UX-004: everyone has a Today page, fleet-only people included.
    expect(lenses.map((l) => l.id)).toEqual(["command", "fleet"]);
    expect(lenses[0]!.home).toBe("/admin/command/today");
    expect(lenses[1]!.home).toBe("/admin/fleet/orders");
  });

  it("finds the lens of a page by its longest nav href", () => {
    const lenses = buildLenses({ ...base, isOwner: true, hasFleet: true });
    expect(lensForPath("/admin/fleet/orders/42", lenses)).toBe("fleet");
    expect(lensForPath("/admin/fleet/users/7", lenses)).toBe("workspace");
    expect(lensForPath("/admin/finance/ledger/expenses", lenses)).toBe("finance");
    expect(lensForPath("/admin/station/tanks/1", lenses)).toBe("station");
    expect(lensForPath("/admin/elsewhere", lenses, "fleet")).toBe("fleet");
  });
});

describe("UX-003 proxy", () => {
  const prev = process.env.APP_DOMAIN;
  beforeAll(() => {
    process.env.APP_DOMAIN = "opstrack.test";
  });
  afterAll(() => {
    process.env.APP_DOMAIN = prev;
  });
  const host = "acme.opstrack.test";
  const session = () => `${sessionCookieNames("TENANT")[0]}=x`;
  const call = (path: string, cookie?: string) =>
    proxy(new NextRequest(`https://${host}${path}`, { headers: { host, ...(cookie ? { cookie } : {}) } }));

  it("301s an old bookmark to its lens, keeping the query", () => {
    const res = call("/admin/orders/42?tab=trips", session());
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toMatch(/\/admin\/fleet\/orders\/42\?tab=trips$/);
  });

  it("rewrites a new URL to the page that serves it", () => {
    const res = call("/admin/fleet/orders", session());
    expect(res.headers.get("x-middleware-rewrite")).toMatch(/\/admin\/orders$/);
  });

  it("remembers a well-formed scope in a server-set cookie", () => {
    const res = call("/admin/station?scope=station:s1", session());
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toContain("ot_scope=station%3As1");
    expect(cookie.toLowerCase()).toContain("httponly");
    expect(cookie.toLowerCase()).toContain("samesite=lax");
    expect(call("/admin/station?scope=bad value", session()).headers.get("set-cookie") ?? "").not.toContain("ot_scope");
  });
});
