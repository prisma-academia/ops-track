import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { hashPassword, recordPassword, validatePolicy } from "@/lib/auth/password";
import { verifyOtp } from "@/lib/auth/otp";
import { isValidSlug, RESERVED_SLUGS } from "@/lib/auth/context";
import { TENANT_BUILTIN_ROLES, ALL_TENANT_PERMISSION_KEYS } from "@/lib/auth/permissions";
import { sendEmail } from "@/lib/email/send";
import { inviteEmail } from "@/lib/email/templates";
import { emailBrandFromTenant } from "@/lib/email/branding";
import { ok } from "@/lib/api/respond";
import { handleError, DomainError } from "@/lib/api/errors";
import { requireCsrf } from "@/lib/api/csrf-guard";
import { runWithContext } from "@/lib/db/tenant-context";
import { provisionSubscription } from "@/lib/billing/provision";
import { createWorkspaceDefaults } from "@/lib/tenant/provision-defaults";
import { enforceRateLimit, RATE_PRESETS } from "@/lib/auth/rate-limit";
import { isDisposableEmail, signupDailyCap } from "@/lib/auth/signup-guard";
import { RegisterBody } from "../start/route";
import { urls } from "@/lib/hosts";
import { mintHandoff } from "@/lib/auth/handoff";
import { requestMeta } from "@/lib/auth/audit";
import { saleablePlans, suggestPlan } from "@/lib/billing/suggest-plan";
import { selfServeBillingEnabled } from "@/lib/billing/access";

const QUARANTINE_DAYS = 90;

const VerifyBody = RegisterBody.extend({
  code: z.string().regex(/^\d{6}$/),
});

export async function POST(request: Request) {
  try {
    await requireCsrf(request);
    const body = VerifyBody.parse(await request.json());
    await enforceRateLimit(RATE_PRESETS.REGISTER, [body.email.toLowerCase(), body.slug]);

    if (isDisposableEmail(body.email)) {
      throw new DomainError(400, "email_not_allowed", "Please use a work or personal e-mail address, not a temporary one.");
    }
    // SEC-016: platform-wide brake on new workspaces per 24 h.
    const recent = await prisma.tenant.count({ where: { createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
    if (recent >= signupDailyCap()) {
      throw new DomainError(503, "signup_paused", "Sign-ups are paused for a moment. Please try again later or contact us.");
    }

    const policy = validatePolicy(body.password);
    if (!policy.ok) throw new DomainError(400, "weak_password", policy.reason);

    if (!isValidSlug(body.slug) || RESERVED_SLUGS.has(body.slug)) {
      throw new DomainError(400, "invalid_slug", "Slug is reserved or invalid.");
    }
    const existingTenant = await prisma.tenant.findUnique({ where: { slug: body.slug } });
    if (existingTenant) {
      if (existingTenant.status === "ARCHIVED" && existingTenant.archivedAt) {
        const cutoff = new Date(existingTenant.archivedAt.getTime() + QUARANTINE_DAYS * 24 * 60 * 60 * 1000);
        if (Date.now() < cutoff.getTime()) {
          throw new DomainError(409, "slug_quarantined", "Slug is quarantined.");
        }
      } else {
        throw new DomainError(409, "slug_taken", "Slug already in use.");
      }
    }

    const otp = await verifyOtp({
      identifier: body.email.toLowerCase(),
      code: body.code,
      purpose: "TENANT_REGISTRATION",
    });
    if (!otp.ok) {
      throw new DomainError(401, `otp_${otp.reason}`, "Code is invalid or expired.");
    }

    const passwordHash = await hashPassword(body.password);

    // SS-002: the modules the owner chose (both when an older client sent none),
    // and the plan the wizard suggested for the size they gave.
    const modules = body.modules?.length ? [...new Set(body.modules)] : ["FLEET", "STATION"];
    const plans = selfServeBillingEnabled() ? await saleablePlans().catch(() => []) : [];
    const suggested = plans.length
      ? suggestPlan({ modules: modules as Array<"STATION" | "FLEET">, stations: body.stationCount ?? 1, trucks: body.truckCount ?? 0 }, plans)
      : null;
    const signupProfile = {
      ...(body.businessType ? { businessType: body.businessType } : {}),
      ...(body.stationCount !== undefined ? { stations: body.stationCount } : {}),
      ...(body.truckCount !== undefined ? { trucks: body.truckCount } : {}),
      ...(suggested ? { suggestedPlan: suggested.code } : {}),
      ...(body.planCode && plans.some((p) => p.code === body.planCode) ? { chosenPlan: body.planCode } : {}),
    };

    const created = await prisma.$transaction(async (tx) => {
      const tenant = await tx.tenant.create({
        data: {
          slug: body.slug,
          name: body.name,
          activeModules: modules,
          settingsJson: Object.keys(signupProfile).length ? { signupProfile } : {},
          companyEmail: body.companyEmail ?? null,
          companyPhone: body.companyPhone ?? null,
          website: body.website ?? null,
          addressLine1: body.addressLine1 ?? null,
          addressLine2: body.addressLine2 ?? null,
          city: body.city ?? null,
          region: body.region ?? null,
          postalCode: body.postalCode ?? null,
          country: body.country ?? null,
        },
      });
      return runWithContext(
        { mode: "tenant-admin", tenantId: tenant.id },
        async () => {
      for (const r of TENANT_BUILTIN_ROLES) {
        await tx.roleTemplate.create({
          data: {
            scope: "TENANT",
            tenantId: tenant.id,
            name: r.name,
            permissions: [...r.permissions],
            isSystem: true,
            module: r.module,
          },
        });
      }
      // SS-002: self-serve signups start a trial subscription (billing on).
      const provisioned = await provisionSubscription(tx, tenant.id, { trialEndsAt: null, source: "self_serve" });
      if (provisioned?.trialEndsAt) {
        await tx.tenant.update({ where: { id: tenant.id }, data: { trialStartedAt: new Date(), trialEndsAt: provisioned.trialEndsAt } });
      }
      // PLAT-002: the INTERNAL organisation, so stations can be added (or imported) straight away.
      await createWorkspaceDefaults(tx, tenant);
      const owner = await tx.tenantUser.create({
        data: {
          tenantId: tenant.id,
          email: body.email.toLowerCase(),
          firstName: body.firstName,
          lastName: body.lastName,
          otherName: body.otherName ?? null,
          phone: body.phone ?? null,
          passwordHash,
          mustChangePassword: false,
          isOwner: true,
          stationPermissions: [...ALL_TENANT_PERMISSION_KEYS],
          fleetPermissions: [...ALL_TENANT_PERMISSION_KEYS],
        },
      });
      await tx.tenant.update({ where: { id: tenant.id }, data: { ownerUserId: owner.id } });
      await tx.activityLog.create({
        data: {
          tenantId: tenant.id,
          actorType: "SYSTEM",
          actorId: null,
          action: "tenant.self_register",
          targetType: "Tenant",
          targetId: tenant.id,
          afterJson: { slug: tenant.slug, name: tenant.name, ownerEmail: owner.email, modules, ...signupProfile } as object,
        },
      });
      return { tenant, owner };
        }
      );
    });

    await recordPassword("TENANT", created.owner.id, passwordHash);

    const loginUrl = urls.tenant(body.slug, "/admin/auth/login");
    await sendEmail({
      to: body.email,
      subject: `Welcome to ${body.name}`,
      html: inviteEmail({
        name: `${body.firstName} ${body.lastName}`,
        loginUrl,
        tempPassword: "(the password you set during registration)",
        subjectLabel: `${body.name} — sign in to your admin console`,
        brand: emailBrandFromTenant(created.tenant),
      }),
    });

    // SS-003 / DOM-005: land the new owner on their workspace already signed
    // in (single-use, 60 s, this browser only). The e-mail keeps the login link.
    const code = await mintHandoff(prisma, {
      tenantId: created.tenant.id,
      userId: created.owner.id,
      userType: "TENANT",
      userAgent: requestMeta(request).userAgent,
    }).catch(() => null);
    return ok({ redirectUrl: code ? `${urls.tenant(body.slug, "/admin/auth/handoff")}#code=${code}` : loginUrl });
  } catch (e) {
    return handleError(e);
  }
}
