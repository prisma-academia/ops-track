import { z } from "zod";
import { validatePolicy } from "@/lib/auth/password";
import { issueOtp } from "@/lib/auth/otp";
import { assertSlugUsable } from "@/lib/tenant/slug-availability";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { enforceRateLimit, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { assertSignupAllowed } from "@/lib/auth/signup-guard";
import { clientIpFrom } from "@/lib/net/client-ip";

/** SS-002: what the workspace wizard asks about the business. */
export const BUSINESS_TYPES = ["station_operator", "haulage", "station_and_haulage", "distributor", "other"] as const;

export const RegisterBody = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  otherName: z.string().max(100).optional(),
  phone: z.string().max(40).optional(),
  email: z.email(),
  password: z.string().min(12),
  // company
  name: z.string().min(1).max(200),
  slug: z.string().min(3).max(32).regex(/^[a-z0-9-]+$/),
  companyEmail: z.email().optional(),
  companyPhone: z.string().max(40).optional(),
  website: z.string().max(200).optional(),
  addressLine1: z.string().max(200).optional(),
  addressLine2: z.string().max(200).optional(),
  city: z.string().max(100).optional(),
  region: z.string().max(100).optional(),
  postalCode: z.string().max(40).optional(),
  country: z.string().max(2).optional(),
  // SS-002 workspace wizard (all optional so older clients still validate).
  modules: z.array(z.enum(["STATION", "FLEET"])).min(1).max(2).optional(),
  businessType: z.enum(BUSINESS_TYPES).optional(),
  stationCount: z.number().int().min(0).max(10_000).optional(),
  truckCount: z.number().int().min(0).max(100_000).optional(),
  planCode: z.string().max(40).regex(/^[a-z0-9-]+$/).optional(),
  // SS-001: Turnstile token (required only when TURNSTILE_SECRET_KEY is set).
  captchaToken: z.string().max(2048).optional(),
});

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const body = RegisterBody.parse(await request.json());
    await enforceRateLimit(RATE_PRESETS.REGISTER, [body.email.toLowerCase(), body.slug]);
    await assertSignupAllowed({ email: body.email, ip: clientIpFrom(request.headers), captchaToken: body.captchaToken });

    const policy = validatePolicy(body.password);
    if (!policy.ok) throw new DomainError(400, "weak_password", policy.reason);

    // SEC-016: reserved, blocked, taken, quarantined and brand-like addresses are refused.
    await assertSlugUsable(body.slug, { selfServe: true });

    const result = await issueOtp({
      identifier: body.email.toLowerCase(),
      purpose: "TENANT_REGISTRATION",
      tenantId: null,
      tenantName: body.name,
    });
    if (!result.sent) {
      throw new DomainError(429, "rate_limited", "Too many requests. Try again later.");
    }
    return ok({ otpSent: true });
  } catch (e) {
    return handleError(e, request);
  }
}
