import { describe, expect, it } from "vitest";
import { isAuthorizedCronRequest } from "@/lib/api/cron-auth";

describe("SEC-004 cron auth", () => {
  const secret = "s3cr3t-s3cr3t-s3cr3t";
  it("rejects when the secret is unset (no 'Bearer undefined')", () => {
    expect(isAuthorizedCronRequest("Bearer undefined", undefined)).toBe(false);
    expect(isAuthorizedCronRequest("Bearer ", "")).toBe(false);
  });
  it("rejects short secrets", () => {
    expect(isAuthorizedCronRequest("Bearer short", "short")).toBe(false);
  });
  it("rejects wrong or missing headers", () => {
    expect(isAuthorizedCronRequest(null, secret)).toBe(false);
    expect(isAuthorizedCronRequest(`Basic ${secret}`, secret)).toBe(false);
    expect(isAuthorizedCronRequest(`Bearer ${secret}x`, secret)).toBe(false);
  });
  it("accepts the exact bearer secret", () => {
    expect(isAuthorizedCronRequest(`Bearer ${secret}`, secret)).toBe(true);
  });
});
