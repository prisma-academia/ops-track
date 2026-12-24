import {
  contrastText,
  resolveEmailBrand,
  tint,
  type EmailBrand,
} from "@/lib/email/branding";
import { DEFAULT_PRIMARY_COLOR } from "@/lib/tenant/settings";
import { emailDocument, escapeText, html, join, safeColor, safeHref, textToParagraphs, type EmailDocument, type SafeHtml } from "@/lib/email/html";

export type { EmailBrand };

/**
 * SEC-017: every template is built with `html\`\`` (lib/email/html.ts), which
 * escapes each value it is given; links pass `safeHref`, colours `safeColor`.
 * Templates return the finished document (`EmailDocument`, a string) for `sendEmail`.
 */

/** Escape a user-controlled value for e-mail HTML. Prefer `html\`\`` from lib/email/html. */
export function escapeHtml(s: string | null | undefined): string {
  return escapeText(s ?? "");
}

type Brand = EmailBrand & { primaryColor: string };

function brandFor(input?: Partial<EmailBrand> | null): Brand {
  const b = resolveEmailBrand(input);
  return { ...b, primaryColor: safeColor(b.primaryColor, DEFAULT_PRIMARY_COLOR) };
}

const P = "margin:0 0 20px 0;font-size:15px;line-height:1.6;color:#334155;";

function ctaButton(href: string, label: string, bg: string): SafeHtml {
  const fg = contrastText(bg);
  return html`<a href="${safeHref(href)}" target="_blank" style="display:inline-block;background:${bg};color:${fg};font-size:15px;font-weight:600;line-height:1;text-decoration:none;padding:14px 28px;border-radius:8px;border:1px solid ${bg};">
      ${label}
    </a>`;
}

function ctaBlock(href: string, label: string, primary: string, note?: string): SafeHtml {
  const link = safeHref(href);
  return html`<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;">
      <tr><td>${ctaButton(link, label, primary)}</td></tr>
    </table>
    <p style="margin:0;font-size:12px;line-height:1.5;color:#94a3b8;">${note ? html`${note}<br />` : ""}If the button doesn't work, copy this link:<br /><a href="${link}" style="color:${primary};word-break:break-all;">${link}</a></p>`;
}

function codeBox(code: string, primary: string, label = "Temporary login code"): SafeHtml {
  const bg = tint(primary, 0.9);
  const numeric = /^\d{6,10}$/.test(code);
  const tracking = numeric ? "0.28em" : "0.04em";
  const size = numeric ? "32px" : "18px";
  return html`<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 24px 0;">
      <tr>
        <td style="background:${bg};border:1px solid ${primary};border-radius:10px;padding:18px 16px;text-align:center;">
          <p style="margin:0 0 6px 0;font-size:11px;font-weight:600;letter-spacing:0.12em;text-transform:uppercase;color:${primary};">${label}</p>
          <p style="margin:0;font-size:${size};font-weight:700;letter-spacing:${tracking};font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:#0f172a;word-break:break-all;">${code}</p>
        </td>
      </tr>
    </table>`;
}

function heading(eyebrow: string, title: string, primary: string): SafeHtml {
  return html`<p style="margin:0 0 8px 0;font-size:13px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${primary};">${eyebrow}</p>
    <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.3;color:#0f172a;">${title}</h1>`;
}

function shell(input: { title: string; preview: string; brand: Brand; body: SafeHtml }): EmailDocument {
  const brand = input.brand;
  const primary = brand.primaryColor;
  const logoUrl = brand.logoUrl ? safeHref(brand.logoUrl) : "#";
  const logo =
    logoUrl !== "#"
      ? html`<img src="${logoUrl}" alt="${brand.companyName}" height="40" style="height:40px;max-height:40px;max-width:200px;width:auto;display:block;margin:0 auto;border:0;outline:none;text-decoration:none;" />`
      : html`<div style="font-size:20px;font-weight:700;letter-spacing:-0.02em;color:${primary};">${brand.companyName}</div>`;

  return emailDocument(html`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <meta name="color-scheme" content="light" />
  <title>${input.title}</title>
</head>
<body style="margin:0;padding:0;background:#f1f5f9;color:#0f172a;font-family:ui-sans-serif,system-ui,-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${input.preview}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;box-shadow:0 8px 24px rgba(15,23,42,0.06);">
          <tr>
            <td style="padding:28px 32px 20px 32px;text-align:center;border-bottom:1px solid #f1f5f9;">
              ${logo}
            </td>
          </tr>
          <tr>
            <td style="height:4px;line-height:4px;font-size:0;background:${primary};">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding:32px;">
              ${input.body}
            </td>
          </tr>
          <tr>
            <td style="padding:18px 32px;background:#f8fafc;border-top:1px solid #e2e8f0;">
              <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;text-align:center;">
                This is an automated message from ${brand.companyName}. Please do not reply.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`);
}

function greeting(name?: string | null): SafeHtml {
  return html`<p style="${P}">${name ? `Hi ${name},` : "Hi,"}</p>`;
}

export function inviteEmail(input: {
  name?: string | null;
  loginUrl: string;
  tempPassword: string;
  subjectLabel: string;
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = brandFor(input.brand);
  const isOtpCode = /^\d{8,10}$/.test(input.tempPassword);
  const intro = isOtpCode
    ? html`You've been invited to <strong>${input.subjectLabel}</strong>. Sign in with the code below, then set your own password.`
    : html`You've been invited to <strong>${input.subjectLabel}</strong>. Sign in with the password you created, then continue to your workspace.`;

  const body = html`
    ${heading("You're invited", `Join ${input.subjectLabel}`, brand.primaryColor)}
    ${greeting(input.name)}
    <p style="${P}">${intro}</p>
    ${isOtpCode ? codeBox(input.tempPassword, brand.primaryColor) : ""}
    ${ctaBlock(input.loginUrl, "Sign in", brand.primaryColor)}
  `;

  return shell({
    title: `You're invited to ${input.subjectLabel}`,
    preview: `Your temporary login code for ${input.subjectLabel}`,
    brand,
    body,
  });
}

export function tempPasswordEmail(input: {
  name?: string | null;
  loginUrl: string;
  tempPassword: string;
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = brandFor(input.brand);
  const isOtpCode = /^\d{8,10}$/.test(input.tempPassword);
  const intro = isOtpCode
    ? "An administrator reset your password. Use this code to sign in, then choose a new password."
    : "An administrator set a new password for your account. Sign in with it below, then change it after you log in.";

  const body = html`
    ${heading("Password reset", isOtpCode ? "Your login code is ready" : "Your password was reset", brand.primaryColor)}
    ${greeting(input.name)}
    <p style="${P}">${intro}</p>
    ${isOtpCode ? codeBox(input.tempPassword, brand.primaryColor) : codeBox(input.tempPassword, brand.primaryColor, "Your new password")}
    ${ctaBlock(input.loginUrl, "Sign in", brand.primaryColor)}
  `;

  return shell({
    title: "Your password was reset",
    preview: isOtpCode
      ? "Use your temporary login code to sign in and set a new password."
      : "An administrator set a new password for your account.",
    brand,
    body,
  });
}

export function otpEmail(input: {
  code: string;
  tenantName: string;
  variant?: "signin" | "registration";
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = brandFor({ companyName: input.tenantName, ...input.brand });
  const isReg = input.variant === "registration";
  const body = html`
    ${heading(isReg ? "Verify email" : "Sign-in code", isReg ? "Confirm your email" : "Your one-time code", brand.primaryColor)}
    <p style="${P}">${
      isReg
        ? html`Use this code to finish creating your account at <strong>${input.tenantName}</strong>.`
        : html`Use this code to sign in to <strong>${input.tenantName}</strong>.`
    }</p>
    ${codeBox(input.code, brand.primaryColor, "Your code")}
    <p style="margin:0;font-size:13px;line-height:1.6;color:#64748b;">This code expires in 5 minutes. If you did not request it, you can ignore this email.</p>
  `;

  return shell({
    title: isReg ? "Verify your email" : "Your sign-in code",
    preview: `Your ${isReg ? "verification" : "sign-in"} code is ${input.code}`,
    brand,
    body,
  });
}

export function passwordResetCodeEmail(input: {
  name?: string | null;
  code: string;
  tenantName: string;
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = brandFor({ companyName: input.tenantName, ...input.brand });
  const body = html`
    ${heading("Password reset", "Your password reset code", brand.primaryColor)}
    ${greeting(input.name)}
    <p style="${P}">Enter this 6-digit code in the app to choose a new password. It expires in 15 minutes.</p>
    ${codeBox(input.code, brand.primaryColor, "Your reset code")}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px 0;">
      <tr>
        <td style="background:#fff7ed;border:1px solid #fdba74;border-radius:10px;padding:14px 16px;">
          <p style="margin:0 0 6px 0;font-size:13px;font-weight:700;color:#9a3412;">Keep this code private</p>
          <p style="margin:0;font-size:13px;line-height:1.55;color:#9a3412;">Never share this OTP with anyone. ${brand.companyName} staff will never ask you for it. If you did not request a reset, you can ignore this email.</p>
        </td>
      </tr>
    </table>
  `;

  return shell({
    title: "Your password reset code",
    preview: `Your password reset code is ${input.code}. Do not share it.`,
    brand,
    body,
  });
}

export function passwordResetEmail(input: {
  name?: string | null;
  resetUrl: string;
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = brandFor(input.brand);
  const body = html`
    ${heading("Password reset", "Reset your password", brand.primaryColor)}
    ${greeting(input.name)}
    <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#334155;">We received a request to reset your password. This link expires in one hour.</p>
    ${ctaBlock(input.resetUrl, "Reset password", brand.primaryColor, "If you did not request this, you can ignore this email.")}
  `;

  return shell({
    title: "Reset your password",
    preview: "Use this link to choose a new password. It expires in one hour.",
    brand,
    body,
  });
}

/** PLAT-002 (US-1.1): a new workspace owner chooses their own password from a one-time link (no password in e-mail). */
export function activationEmail(input: {
  name?: string | null;
  workspaceName: string;
  activateUrl: string;
  expiresInHours: number;
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = resolveEmailBrand(input.brand);
  const body = html`
    ${heading("Your workspace is ready", `Activate ${input.workspaceName}`, brand.primaryColor)}
    ${greeting(input.name)}
    <p style="${P}">Your OpsTrack workspace has been created and you are its owner. Choose your password to sign in. This link works once and expires in ${input.expiresInHours} hours.</p>
    ${ctaBlock(input.activateUrl, "Choose my password", brand.primaryColor, 'If the link has expired, use "Forgot password" on the sign-in page with this e-mail address.')}
  `;

  return shell({
    title: `Activate ${input.workspaceName}`,
    preview: "Choose your password to start using your workspace.",
    brand,
    body,
  });
}

export function notificationEmail(input: {
  name?: string | null;
  title: string;
  body: string;
  moduleLabel: string;
  brand?: Partial<EmailBrand> | null;
  /** Optional button under the text. */
  action?: { label: string; url: string } | null;
}): EmailDocument {
  const brand = brandFor(input.brand);
  const body = html`
    ${heading(`${input.moduleLabel} notice`, input.title, brand.primaryColor)}
    ${greeting(input.name)}
    ${textToParagraphs(input.body, "margin:0 0 12px 0;font-size:15px;line-height:1.6;color:#334155;")}
    ${input.action ? ctaBlock(input.action.url, input.action.label, brand.primaryColor) : ""}
  `;

  return shell({
    title: input.title,
    preview: input.body.slice(0, 120),
    brand,
    body,
  });
}

/** SEC-017: the staff alert for a new demo request (every field came from a public form). */
export function demoRequestStaffEmail(input: {
  fields: ReadonlyArray<readonly [label: string, value: string | null | undefined]>;
  message?: string | null;
  consoleUrl: string;
}): EmailDocument {
  const brand = brandFor(null);
  const rows = join(
    input.fields
      .filter(([, v]) => v)
      .map(([label, v]) => html`<tr><td style="padding:4px 12px 4px 0;font-size:13px;color:#64748b;vertical-align:top;white-space:nowrap;">${label}</td><td style="padding:4px 0;font-size:14px;color:#0f172a;">${v}</td></tr>`),
  );
  const body = html`
    ${heading("Demo request", "A new demo request", brand.primaryColor)}
    <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 20px 0;">${rows}</table>
    ${input.message ? html`<p style="margin:0 0 6px 0;font-size:13px;font-weight:600;color:#64748b;">Message</p>${textToParagraphs(input.message, P)}` : ""}
    ${ctaBlock(input.consoleUrl, "View in the console", brand.primaryColor)}
  `;
  return shell({ title: "New demo request", preview: "A new demo request is waiting in the console.", brand, body });
}

/** SEC-017: a short platform notice (trial or subscription jobs) with an optional preformatted list. */
export function platformNoticeEmail(input: {
  title: string;
  name?: string | null;
  paragraphs: readonly string[];
  list?: readonly string[];
  brand?: Partial<EmailBrand> | null;
}): EmailDocument {
  const brand = brandFor(input.brand);
  const body = html`
    ${heading("Notice", input.title, brand.primaryColor)}
    ${input.name !== undefined ? greeting(input.name) : ""}
    ${join(input.paragraphs.map((p) => html`<p style="${P}">${p}</p>`))}
    ${input.list?.length ? html`<ul style="margin:0 0 20px 0;padding-left:20px;font-size:14px;line-height:1.6;color:#334155;">${join(input.list.map((l) => html`<li>${l}</li>`))}</ul>` : ""}
  `;
  return shell({ title: input.title, preview: input.paragraphs[0]?.slice(0, 120) ?? input.title, brand, body });
}

/** Q4 follow-up (CON-012): the copy of a person's data is ready (signed link, valid until `expiresAt`). */
export function dsrExportReadyEmail(input: { name?: string | null; reference: string; downloadUrl: string; expiresAt: Date; brand?: Partial<EmailBrand> | null }): EmailDocument {
  const brand = brandFor(input.brand);
  const until = input.expiresAt.toLocaleDateString("en-NG", { day: "numeric", month: "long", year: "numeric" });
  const body = html`
    ${heading("Your data", "Your copy of your data is ready", brand.primaryColor)}
    ${greeting(input.name)}
    <p style="${P}">You asked us for a copy of the personal data we hold about you (request ${input.reference}). The archive has your records as data.json and as CSV files you can open in a spreadsheet.</p>
    ${ctaBlock(input.downloadUrl, "Download your data", brand.primaryColor, `The link works until ${until}. Anyone with the link can open it, so don't forward this e-mail.`)}
  `;
  return shell({ title: "Your copy of your data", preview: `Your data export (${input.reference}) is ready to download.`, brand, body });
}
