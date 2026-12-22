import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory fakes for the two tables findActiveOtpReset touches.
type Attempt = { identifier: string; scope: string; success: boolean; createdAt: Date };
type Token = {
  id: string;
  tokenHash: string;
  userType: string;
  userId: string;
  tenantId: string | null;
  expiresAt: Date;
  consumedAt: Date | null;
};

const db = vi.hoisted(() => ({ attempts: [] as Attempt[], tokens: [] as Token[] }));

vi.mock("@/lib/db/client", () => ({
  prisma: {
    loginAttempt: {
      count: async ({ where }: { where: { identifier: string; scope: string; success: boolean; createdAt: { gte: Date } } }) =>
        db.attempts.filter(
          (a) =>
            a.identifier === where.identifier &&
            a.scope === where.scope &&
            a.success === where.success &&
            a.createdAt >= where.createdAt.gte,
        ).length,
      create: async ({ data }: { data: Omit<Attempt, "createdAt"> }) => {
        db.attempts.push({ ...data, createdAt: new Date() });
        return data;
      },
    },
    passwordResetToken: {
      findUnique: async ({ where }: { where: { tokenHash: string } }) =>
        db.tokens.find((t) => t.tokenHash === where.tokenHash) ?? null,
      updateMany: async ({ where, data }: { where: { userType: string; userId: string }; data: { consumedAt: Date } }) => {
        for (const t of db.tokens) {
          if (t.userType === where.userType && t.userId === where.userId && !t.consumedAt) t.consumedAt = data.consumedAt;
        }
        return { count: 1 };
      },
    },
  },
}));
vi.mock("@/lib/email/send", () => ({ sendEmail: vi.fn() }));

import {
  findActiveOtpReset,
  hashPasswordResetOtp,
  isOtpBudgetExhausted,
  OTP_MAX_FAILURES_SHORT,
} from "@/lib/auth/password-reset-otp";

const USER = "user_1";
const CODE = "424242";

function seedToken() {
  db.tokens.push({
    id: "t1",
    tokenHash: hashPasswordResetOtp(USER, CODE),
    userType: "PLATFORM",
    userId: USER,
    tenantId: null,
    expiresAt: new Date(Date.now() + 10 * 60_000),
    consumedAt: null,
  });
}

beforeEach(() => {
  db.attempts.length = 0;
  db.tokens.length = 0;
});

describe("SEC-001 password reset OTP brute-force protection", () => {
  it("accepts the correct code when no failures are recorded", async () => {
    seedToken();
    const row = await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: CODE });
    expect(row?.id).toBe("t1");
  });

  it("records a failure for each wrong guess", async () => {
    seedToken();
    await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: "000000" });
    await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: "000001" });
    expect(db.attempts).toHaveLength(2);
    expect(db.attempts[0]).toMatchObject({ identifier: `PLATFORM:${USER}`, success: false });
  });

  it("invalidates the code once the per-account budget is spent, even for the right code", async () => {
    seedToken();
    for (let i = 0; i < OTP_MAX_FAILURES_SHORT; i++) {
      expect(
        await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: String(i).padStart(6, "0") }),
      ).toBeNull();
    }
    expect(db.tokens[0].consumedAt).not.toBeNull();
    expect(await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: CODE })).toBeNull();
  });

  it("does not let a fresh code reset the budget", async () => {
    for (let i = 0; i < OTP_MAX_FAILURES_SHORT; i++) {
      await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: "111111" });
    }
    seedToken(); // attacker requests a new code
    expect(await findActiveOtpReset({ userType: "PLATFORM", userId: USER, code: CODE })).toBeNull();
  });

  it("budget helper covers both windows", () => {
    expect(isOtpBudgetExhausted(0, 0)).toBe(false);
    expect(isOtpBudgetExhausted(5, 5)).toBe(true);
    expect(isOtpBudgetExhausted(0, 10)).toBe(true);
  });
});
