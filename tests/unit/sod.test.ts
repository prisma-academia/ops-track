import { describe, expect, it } from "vitest";
import { assertCanApprove } from "@/lib/auth/sod";
import { PERMISSIONS } from "@/lib/auth/permissions";

const KEY = PERMISSIONS.TENANT_EXPENSES_WRITE.key;

describe("SEC-007 segregation of duties", () => {
  it("blocks self-approval", () => {
    expect(() =>
      assertCanApprove({ actor: { userId: "u", isOwner: false, permissions: new Set([KEY]) }, permission: KEY, recordedById: "u", what: "an expense" }),
    ).toThrow(/recorded yourself/);
  });
  it("blocks approvers who only hold mobile permissions", () => {
    expect(() =>
      assertCanApprove({ actor: { userId: "u", isOwner: false, permissions: new Set(["mobile.tenant.expenses:write"]) }, permission: KEY, recordedById: "x", what: "an expense" }),
    ).toThrow(/permission/);
  });
  it("allows a different user holding the web permission", () => {
    expect(() =>
      assertCanApprove({ actor: { userId: "u", isOwner: false, permissions: new Set([KEY]) }, permission: KEY, recordedById: "x", what: "an expense" }),
    ).not.toThrow();
  });
  it("exempts the owner", () => {
    expect(() =>
      assertCanApprove({ actor: { userId: "o", isOwner: true, permissions: new Set() }, permission: KEY, recordedById: "o", what: "an expense" }),
    ).not.toThrow();
  });
});
