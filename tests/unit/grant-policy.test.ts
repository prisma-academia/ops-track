import { describe, expect, it } from "vitest";
import { assertCanActOnUser, assertCanChangeGrants, permissionDelta } from "@/lib/auth/grant-policy";

const admin = { userId: "a", privileged: false, held: new Set(["users:write", "sales:read"]) };
const owner = { userId: "o", privileged: true, held: new Set<string>() };

describe("SEC-006 grant policy", () => {
  it("computes the symmetric delta", () => {
    expect(permissionDelta(["a", "b"], ["b", "c"])).toEqual(["a", "c"]);
  });
  it("blocks self-grant even for privileged actors", () => {
    expect(() =>
      assertCanChangeGrants({ actor: owner, targetId: "o", targetPrivileged: true, before: [], after: ["x"] }),
    ).toThrow(/own permissions/);
  });
  it("blocks granting permissions the actor does not hold", () => {
    expect(() =>
      assertCanChangeGrants({ actor: admin, targetId: "t", targetPrivileged: false, before: [], after: ["payments:approve"] }),
    ).toThrow(/permissions you hold/);
  });
  it("blocks removing permissions the actor does not hold", () => {
    expect(() =>
      assertCanChangeGrants({ actor: admin, targetId: "t", targetPrivileged: false, before: ["payments:approve"], after: [] }),
    ).toThrow();
  });
  it("allows changes within the actor's own set", () => {
    expect(() =>
      assertCanChangeGrants({ actor: admin, targetId: "t", targetPrivileged: false, before: ["x"], after: ["x", "sales:read"] }),
    ).not.toThrow();
  });
  it("protects privileged targets from non-privileged actors", () => {
    expect(() =>
      assertCanChangeGrants({ actor: admin, targetId: "t", targetPrivileged: true, before: [], after: [] }),
    ).toThrow(/owner/);
  });
  it("lets the owner grant anything to others", () => {
    expect(() =>
      assertCanChangeGrants({ actor: owner, targetId: "t", targetPrivileged: false, before: [], after: ["anything"] }),
    ).not.toThrow();
  });
});

describe("SEC-006 acting on another user", () => {
  it("blocks resetting an owner's password as a non-owner", () => {
    expect(() =>
      assertCanActOnUser({ actor: admin, target: { id: "o", privileged: true, permissions: [] }, action: "reset" }),
    ).toThrow(/owner/);
  });
  it("blocks acting on users who outrank the actor", () => {
    expect(() =>
      assertCanActOnUser({ actor: admin, target: { id: "t", privileged: false, permissions: ["payments:approve"] }, action: "reset" }),
    ).toThrow(/do not hold/);
  });
  it("allows acting on users within the actor's permissions", () => {
    expect(() =>
      assertCanActOnUser({ actor: admin, target: { id: "t", privileged: false, permissions: ["sales:read"] }, action: "reset" }),
    ).not.toThrow();
  });
  it("blocks acting on yourself", () => {
    expect(() =>
      assertCanActOnUser({ actor: admin, target: { id: "a", privileged: false, permissions: [] }, action: "reset" }),
    ).toThrow();
  });
});
