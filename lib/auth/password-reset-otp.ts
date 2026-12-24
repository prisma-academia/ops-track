import { randomInt } from "node:crypto";
import { prisma } from "@/lib/db/client";
import { hashOpaqueToken } from "@/lib/auth/tokens";
import { sendEmail } from "@/lib/email/send";
import { passwordResetCodeEmail } from "@/lib/email/templates";
import type { EmailBrand } from "@/lib/email/branding";
import type { SessionUserType } from "@/lib/generated/prisma/enums";

const OTP_TTL_MS = 1000 * 60 * 15;

/**
 * Brute-force protection for 6-digit codes (SEC-001).
 * Failed guesses are counted per *account* (not per IP or per code) in the
 * durable LoginAttempt table, so rotating IPs or re-requesting a code does not
 * reset the budget. When a budget is exhausted every active code for the
 * account is invalidated and lookups fail until the window passes.
 */
export const OTP_ATTEMPT_SCOPE = "password-reset-otp";
export const OTP_MAX_FAILURES_SHORT = 5;
export const OTP_SHORT_WINDOW_MS = 1000 * 60 * 15;
export const OTP_MAX_FAILURES_DAY = 10;
export const OTP_DAY_WINDOW_MS = 1000 * 60 * 60 * 24;

function otpAttemptIdentifier(userType: SessionUserType, userId: string): string {
  return `${userType}:${userId}`;
}

export function isOtpBudgetExhausted(failuresShort: number, failuresDay: number): boolean {
  return failuresShort >= OTP_MAX_FAILURES_SHORT || failuresDay >= OTP_MAX_FAILURES_DAY;
}

async function otpFailureCounts(identifier: string, now = Date.now()) {
  const [short, day] = await Promise.all([
    prisma.loginAttempt.count({
      where: {
        identifier,
        scope: OTP_ATTEMPT_SCOPE,
        success: false,
        createdAt: { gte: new Date(now - OTP_SHORT_WINDOW_MS) },
      },
    }),
    prisma.loginAttempt.count({
      where: {
        identifier,
        scope: OTP_ATTEMPT_SCOPE,
        success: false,
        createdAt: { gte: new Date(now - OTP_DAY_WINDOW_MS) },
      },
    }),
  ]);
  return { short, day };
}

async function invalidateActiveOtps(userType: SessionUserType, userId: string): Promise<void> {
  await prisma.passwordResetToken.updateMany({
    where: { userType, userId, consumedAt: null },
    data: { consumedAt: new Date() },
  });
}

export function hashPasswordResetOtp(userId: string, code: string): string {
  return hashOpaqueToken(`otp:${userId}:${code}`);
}

export async function issuePasswordResetOtp(input: {
  userType: SessionUserType;
  userId: string;
  tenantId: string | null;
  email: string;
  name: string | null;
  tenantName: string;
  brand?: EmailBrand;
}): Promise<void> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const tokenHash = hashPasswordResetOtp(input.userId, code);
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);

  await prisma.passwordResetToken.deleteMany({
    where: { userType: input.userType, userId: input.userId, consumedAt: null },
  });
  await prisma.passwordResetToken.create({
    data: {
      tokenHash,
      userType: input.userType,
      userId: input.userId,
      tenantId: input.tenantId,
      expiresAt,
    },
  });

  await sendEmail({
    to: input.email,
    subject: "Reset your password",
    html: passwordResetCodeEmail({
      name: input.name,
      code,
      tenantName: input.tenantName,
      brand: input.brand,
    }),
  });
}

export async function findActiveOtpReset(input: {
  userType: SessionUserType;
  userId: string;
  code: string;
  ip?: string | null;
}) {
  const identifier = otpAttemptIdentifier(input.userType, input.userId);
  const before = await otpFailureCounts(identifier);
  if (isOtpBudgetExhausted(before.short, before.day)) {
    await invalidateActiveOtps(input.userType, input.userId);
    return null;
  }

  const row = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashPasswordResetOtp(input.userId, input.code) },
  });
  const valid =
    !!row &&
    !row.consumedAt &&
    row.userType === input.userType &&
    row.userId === input.userId &&
    row.expiresAt.getTime() >= Date.now();

  if (!valid) {
    await prisma.loginAttempt.create({
      data: { identifier, scope: OTP_ATTEMPT_SCOPE, success: false, ip: input.ip ?? null },
    });
    if (isOtpBudgetExhausted(before.short + 1, before.day + 1)) {
      await invalidateActiveOtps(input.userType, input.userId);
    }
    return null;
  }
  return row;
}
