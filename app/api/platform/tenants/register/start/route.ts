import { z } from "zod";
import { assertOwnerPassword } from "@/lib/tenant/provision-defaults";
import { issueOtp } from "@/lib/auth/otp";
import { assertSlugUsable } from "@/lib/tenant/slug-availability";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { requirePlatformActor, PERMISSIONS } from "@/lib/auth/guards";

export const PlatformRegisterBody = z.object({
  firstName: z.string().min(1, "First name is required").max(100),
  lastName: z.string().min(1, "Last name is required").max(100),
  otherName: z.string().max(100).optional().or(z.literal("")),
  phone: z.string().max(40).optional().or(z.literal("")),
  email: z.email("Invalid email address"),
  // PLAT-002 (US-1.1): with sendActivationLink the owner chooses their own
  // password from a one-time link and staff never set one.
  sendActivationLink: z.boolean().default(false),
  password: z.string().max(200).optional().or(z.literal("")),

  // Company details
  name: z.string().min(1, "Company name is required").max(200),
  slug: z.string().min(3, "Slug must be at least 3 characters").max(32).regex(/^[a-z0-9-]+$/, "Lowercase letters, digits, hyphens only."),
  companyEmail: z.email().optional().or(z.literal("")),
  companyPhone: z.string().max(40).optional().or(z.literal("")),
  website: z.string().max(200).optional().or(z.literal("")),
  addressLine1: z.string().max(200).optional().or(z.literal("")),
  addressLine2: z.string().max(200).optional().or(z.literal("")),
  city: z.string().max(100).optional().or(z.literal("")),
  region: z.string().max(100).optional().or(z.literal("")),
  postalCode: z.string().max(40).optional().or(z.literal("")),
  country: z.string().max(2).optional().or(z.literal("")),

  // Platform admin configuration
  status: z.enum(["ACTIVE", "SUSPENDED"]).default("ACTIVE"),
  enableTrial: z.boolean().default(true),
  trialDays: z.coerce.number().int().min(0).max(365).default(14),
  activeModules: z.array(z.string()).default(["FLEET", "STATION"]),
  mustChangePassword: z.boolean().default(false),
});

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    await requirePlatformActor(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);

    const body = PlatformRegisterBody.parse(await request.json());

    assertOwnerPassword(body);

    // SEC-016: reserved, blocked, taken, quarantined addresses are refused.
    await assertSlugUsable(body.slug, { selfServe: false });

    const result = await issueOtp({
      identifier: body.email.toLowerCase(),
      purpose: "TENANT_REGISTRATION",
      tenantId: null,
      tenantName: body.name,
      emailVariant: "registration",
    });

    if (!result.sent) {
      throw new DomainError(429, "rate_limited", "Too many verification requests. Please try again later.");
    }

    // SEC-016: the code goes to the owner's inbox only. Staff ask the owner for it,
    // which is what proves the address is theirs (it used to be returned here).
    return ok({ otpSent: true });
  } catch (e) {
    return handleError(e);
  }
}
