import { describe, expect, it } from "vitest";
import { CONTRACTS_VERSION, LoginBody, SYNC_COMMANDS, SyncBatchInput, TenderInput, zUploadedFile } from "@opstrack/contracts";
import { SyncBatchInput as WebSyncBatchInput } from "@/lib/sync/commands";
import { TenderInput as WebTenderInput } from "@/lib/station/tenders";

// ARCH-011: written, not run (the owner asked to skip testing for now).
describe("@opstrack/contracts", () => {
  it("is what the web app parses with", () => {
    expect(WebSyncBatchInput).toBe(SyncBatchInput);
    expect(WebTenderInput).toBe(TenderInput);
    expect(CONTRACTS_VERSION).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it("keeps the shapes the app sends today", () => {
    expect(LoginBody.parse({ email: " A@Example.com ", password: "x" }).email).toBe("a@example.com");
    expect(SYNC_COMMANDS["day.open"].safeParse({ stationId: "s1", businessDate: "2026-12-01" }).success).toBe(true);
    expect(SyncBatchInput.safeParse({ commands: [] }).success).toBe(false);
    expect(zUploadedFile().safeParse("/api/tenant/files/tenants/acme-t1/receipt/0123456789abcdef.jpg").success).toBe(true);
    expect(zUploadedFile().safeParse("not a file").success).toBe(false);
  });
});
