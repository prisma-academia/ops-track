import { afterEach, describe, expect, it, vi } from "vitest";
import { isDisposableEmail, verifyCaptcha } from "@/lib/auth/signup-guard";

describe("SS-001 signup guard", () => {
  afterEach(() => {
    delete process.env.TURNSTILE_SECRET_KEY;
    delete process.env.SIGNUP_BLOCKED_EMAIL_DOMAINS;
  });
  it("blocks disposable domains and their subdomains, plus env extras", () => {
    expect(isDisposableEmail("a@mailinator.com")).toBe(true);
    expect(isDisposableEmail("a@x.yopmail.com")).toBe(true);
    expect(isDisposableEmail("ade@dangote.com")).toBe(false);
    expect(isDisposableEmail("ade@gmail.com")).toBe(false);
    process.env.SIGNUP_BLOCKED_EMAIL_DOMAINS = "spam.ng, junk.io";
    expect(isDisposableEmail("x@junk.io")).toBe(true);
  });
  it("captcha passes when not configured; fails closed when configured", async () => {
    expect(await verifyCaptcha(undefined, null)).toBe(true);
    process.env.TURNSTILE_SECRET_KEY = "0x_test";
    expect(await verifyCaptcha(undefined, null)).toBe(false);
    const okFetch = vi.fn(async () => new Response(JSON.stringify({ success: true }))) as unknown as typeof fetch;
    expect(await verifyCaptcha("tok", "1.2.3.4", okFetch)).toBe(true);
    const down = vi.fn(async () => {
      throw new Error("network");
    }) as unknown as typeof fetch;
    expect(await verifyCaptcha("tok", null, down)).toBe(false);
  });
});
