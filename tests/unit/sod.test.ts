import { describe, expect, it } from "vitest";
import { APPROVAL_RULES, decideApproval, type ApprovalFacts } from "@/lib/auth/approvals";
import { PERMISSIONS } from "@/lib/auth/permissions";

const KEY = PERMISSIONS.TENANT_EXPENSES_WRITE.key;
const facts = (f: Partial<ApprovalFacts> = {}): ApprovalFacts => ({ permission: KEY, recordedById: "x", amount: null, ownerMaySelfApprove: true, ownerThreshold: 0, userLimit: null, ...f });
const staff = (perms: string[] = [KEY]) => ({ userId: "u", isOwner: false, permissions: new Set(perms) });
const owner = { userId: "o", isOwner: true, permissions: new Set<string>() };
const approve = APPROVAL_RULES["expense.approve"];
const code = (d: ReturnType<typeof decideApproval>) => (d.ok ? "ok" : d.code);

describe("SEC-007 / ID-002 approval rules", () => {
  it("blocks self-approval", () => {
    expect(code(decideApproval(approve, staff(), facts({ recordedById: "u" })))).toBe("sod_self_review");
  });
  it("blocks approvers who only hold mobile permissions", () => {
    expect(code(decideApproval(approve, staff(["mobile.tenant.expenses:write"]), facts()))).toBe("approval_forbidden");
  });
  it("allows a different user holding the web permission", () => {
    expect(code(decideApproval(approve, staff(), facts()))).toBe("ok");
  });
  it("exempts the owner, unless the tenant turns the exemption off", () => {
    expect(code(decideApproval(approve, owner, facts({ recordedById: "o" })))).toBe("ok");
    expect(code(decideApproval(approve, owner, facts({ recordedById: "o", ownerMaySelfApprove: false })))).toBe("sod_self_review");
  });
  it("sends amounts at or above the owner threshold to the owner", () => {
    expect(code(decideApproval(approve, staff(), facts({ amount: 100_000, ownerThreshold: 100_000 })))).toBe("owner_approval_required");
    expect(code(decideApproval(approve, owner, facts({ amount: 5_000_000, ownerThreshold: 100_000 })))).toBe("ok");
  });
  it("holds each approver to their own limit below the owner threshold", () => {
    expect(code(decideApproval(approve, staff(), facts({ amount: 60_000, ownerThreshold: 100_000, userLimit: 50_000 })))).toBe("approval_limit_exceeded");
    expect(code(decideApproval(approve, staff(), facts({ amount: 50_000, ownerThreshold: 100_000, userLimit: 50_000 })))).toBe("ok");
    expect(code(decideApproval(approve, staff(), facts({ amount: 90_000, ownerThreshold: 100_000, userLimit: null })))).toBe("ok");
  });
  it("rejections aren't amount-limited", () => {
    expect(code(decideApproval(APPROVAL_RULES["expense.reject"], staff(), facts({ amount: 9_000_000, ownerThreshold: 100_000, userLimit: 10 })))).toBe("ok");
  });
  it("FIN-004: voiding follows the approval limits and maker ≠ checker", () => {
    const v = APPROVAL_RULES["expense.void"];
    expect(code(decideApproval(v, staff(), facts({ recordedById: "u" })))).toBe("sod_self_review");
    expect(code(decideApproval(v, staff(), facts({ amount: 200_000, ownerThreshold: 100_000 })))).toBe("owner_approval_required");
    expect(code(decideApproval(v, owner, facts({ amount: 200_000, ownerThreshold: 100_000 })))).toBe("ok");
  });
});
