import { describe, expect, it } from "vitest";
import { base32Decode, base32Encode, hotp, matchTotp, newTotpSecret, otpauthUri, stepAt } from "@/lib/auth/totp";
import { open, seal } from "@/lib/crypto/secret-box";

// RFC 6238 Appendix B (SHA-1 seed "12345678901234567890", 8 digits).
const SEED = Buffer.from("12345678901234567890");
const VECTORS: Array<[number, string]> = [
  [59, "94287082"],
  [1111111109, "07081804"],
  [1111111111, "14050471"],
  [1234567890, "89005924"],
  [2000000000, "69279037"],
];

describe("ID-005 TOTP", () => {
  it("matches the RFC 6238 test vectors", () => {
    for (const [t, code] of VECTORS) expect(hotp(SEED, Math.floor(t / 30), 8)).toBe(code);
  });

  it("round-trips base32 and accepts a code once, within one step of drift", () => {
    const secret = newTotpSecret();
    expect(base32Encode(base32Decode(secret))).toBe(secret);
    const now = new Date("2026-12-22T12:00:10Z");
    const code = hotp(base32Decode(secret), stepAt(now));
    const step = matchTotp(secret, code, now);
    expect(step).toBe(stepAt(now));
    expect(matchTotp(secret, code, now, step)).toBeNull(); // replay
    expect(matchTotp(secret, code, new Date(now.getTime() + 30_000))).toBe(step); // 30 s late is fine
    expect(matchTotp(secret, code, new Date(now.getTime() + 90_000))).toBeNull(); // too late
    expect(matchTotp(secret, "12345", now)).toBeNull();
  });

  it("builds an otpauth URI", () => {
    expect(otpauthUri("ABC", "a@example.com")).toBe(
      "otpauth://totp/OpsTrack%3Aa%40example.com?secret=ABC&issuer=OpsTrack&algorithm=SHA1&digits=6&period=30",
    );
  });
});

describe("ID-005 secret box", () => {
  it("seals and opens; tampering fails", () => {
    process.env.OTP_PEPPER ??= "test-pepper-123";
    const sealed = seal("JBSWY3DPEHPK3PXP");
    expect(sealed.startsWith("v1.")).toBe(true);
    expect(open(sealed)).toBe("JBSWY3DPEHPK3PXP");
    const parts = sealed.split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => open(parts.join("."))).toThrow();
  });
});
