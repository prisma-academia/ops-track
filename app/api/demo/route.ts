import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { ok } from "@/lib/api/respond";
import { handleError } from "@/lib/api/errors";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";
import { clientIpFrom } from "@/lib/net/client-ip";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { verifyCaptcha } from "@/lib/auth/signup-guard";
import { DomainError } from "@/lib/api/domain-error";
import { escapeHtml as e } from "@/lib/email/templates";
import { urls } from "@/lib/hosts";

// PLAT-002: shared (Redis-backed) limiter, 3 submissions per IP per hour.
const DEMO_PRESET = { name: "demo-request", limit: 3, windowSeconds: 60 * 60 } as const;

const Body = z.object({
  companyName:  z.string().min(1).max(200),
  contactName:  z.string().min(1).max(200),
  email:        z.email(),
  phone:        z.string().max(40).optional(),
  companySize:  z.string().max(20).optional(),
  industry:     z.string().max(100).optional(),
  country:      z.string().max(100).optional(),
  interestedIn: z.array(z.string()).default([]),
  message:      z.string().max(2000).optional(),
  stationCount: z.number().int().min(0).max(100_000).optional(),
  truckCount:   z.number().int().min(0).max(100_000).optional(),
  captchaToken: z.string().max(4096).optional(),
  // Honeypot — must be empty
  _hp:          z.string().max(0).optional(),
});

export async function POST(request: Request) {
  try {
    const ip = clientIpFrom(request.headers) ?? "unknown";

    await enforceRateLimit(DEMO_PRESET, [ip]);

    const raw = await request.json();

    // Honeypot check
    if (raw._hp) {
      return ok({ message: "Received." }); // silently accept bots
    }

    const body = Body.parse(raw);
    // PLAT-002: same Turnstile check as sign-up (no-op until TURNSTILE_SECRET_KEY is set).
    if (!(await verifyCaptcha(body.captchaToken, ip === "unknown" ? null : ip))) {
      throw new DomainError(400, "captcha_failed", "Please complete the security check and try again.");
    }

    const demoRequest = await prisma.demoRequest.create({
      data: {
        companyName:  body.companyName,
        contactName:  body.contactName,
        email:        body.email.toLowerCase(),
        phone:        body.phone ?? null,
        companySize:  body.companySize ?? null,
        industry:     body.industry ?? null,
        country:      body.country ?? null,
        interestedIn: body.interestedIn,
        message:      body.message ?? null,
        stationCount: body.stationCount ?? null,
        truckCount:   body.truckCount ?? null,
        status:       "PENDING",
      },
    });

    // Notify platform admin
    try {
      await sendEmail({
        to: env.PLATFORM_ADMIN_EMAIL ?? "admin@opstrack.app",
        subject: `New Demo Request — ${body.companyName.replace(/[\r\n]+/g, " ").slice(0, 120)}`,
        html: `
          <h2>New Demo Request</h2>
          <p><strong>Company:</strong> ${e(body.companyName)}</p>
          <p><strong>Contact:</strong> ${e(body.contactName)} (${e(body.email)})</p>
          <p><strong>Phone:</strong> ${e(body.phone ?? "—")}</p>
          <p><strong>Size:</strong> ${e(body.companySize ?? "—")}</p>
          <p><strong>Industry:</strong> ${e(body.industry ?? "—")}</p>
          <p><strong>Country:</strong> ${e(body.country ?? "—")}</p>
          <p><strong>Interested in:</strong> ${e(body.interestedIn.join(", ") || "—")}</p>
          <p><strong>Message:</strong> ${e(body.message ?? "—")}</p>
          <p><a href="${e(urls.platform(`/demo-requests/${demoRequest.id}`))}">View in the console →</a></p>
        `,
      });
    } catch {
      // Email failure should not block the response
    }

    return ok({ message: "Your request has been received. We will be in touch within 1 business day." }, undefined, 201);
  } catch (e) {
    return handleError(e);
  }
}