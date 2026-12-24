import { describe, expect, it } from "vitest";
import { assertWriteAllowed } from "@/lib/db/extension";
import { BillingReadOnlyError } from "@/lib/billing/read-only-error";

describe("BIL-012 write policy (Prisma guard)", () => {
  const ro = { access: "read_only" as const };
  it("no policy → everything allowed", () => {
    expect(() => assertWriteAllowed(undefined, "Station", "create")).not.toThrow();
  });
  it("read-only blocks business writes, never reads", () => {
    expect(() => assertWriteAllowed(ro, "Station", "create")).toThrow(BillingReadOnlyError);
    expect(() => assertWriteAllowed(ro, "Expense", "deleteMany")).toThrow(BillingReadOnlyError);
    expect(() => assertWriteAllowed(ro, "Station", "findMany")).not.toThrow();
  });
  it("billing, audit and own-profile writes stay open", () => {
    for (const m of ["BillingInvoice", "BillingPaymentAttempt", "TenantCreditEntry", "ActivityLog"]) {
      expect(() => assertWriteAllowed(ro, m, "create")).not.toThrow();
    }
    expect(() => assertWriteAllowed(ro, "TenantUser", "update")).not.toThrow();
    expect(() => assertWriteAllowed(ro, "TenantUser", "create")).toThrow(BillingReadOnlyError);
  });
  it("suspended capture grace keeps forecourt capture writable until it lapses", () => {
    const now = Date.now();
    const grace = { access: "read_only" as const, captureUntil: now + 1000 };
    expect(() => assertWriteAllowed(grace, "SalesLog", "create", now)).not.toThrow();
    expect(() => assertWriteAllowed(grace, "Station", "create", now)).toThrow(BillingReadOnlyError);
    expect(() => assertWriteAllowed(grace, "SalesLog", "create", now + 2000)).toThrow(BillingReadOnlyError);
    expect(() => assertWriteAllowed({ access: "billing_only", captureUntil: now + 1000 }, "SalesLog", "create", now)).toThrow(BillingReadOnlyError);
  });
});
