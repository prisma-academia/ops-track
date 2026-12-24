import { FormatProvider } from "@/components/format-provider";
import { requireExistingTenant } from "@/lib/auth/tenant-page";
import { DEFAULT_FORMAT_PREFS } from "@/lib/format";
import { tenantFormatPrefs } from "@/lib/format/tenant";
import { currentSupportBanner } from "@/lib/auth/impersonation-session";
import { currentMfaEnrolmentPrompt } from "@/lib/auth/tenant-mfa-settings";
import { SupportSessionBanner } from "@/components/tenant/support-session-banner";
import { StepUpDialog } from "@/components/auth/step-up-dialog";
import { MfaEnrolmentPrompt } from "@/components/profile/mfa-enrolment-prompt";
import { MfaEnrolmentBanner } from "@/components/profile/mfa-enrolment-banner";

/**
 * Wraps the entire tenant-admin segment (`admin/auth/*`, `admin/(station)/*`,
 * and `admin/(fleet)/*`). Enforces that the host resolves to a real,
 * existing tenant before any admin route renders — a nonexistent tenant
 * subdomain 404s here instead of rendering a login form. Session/permission
 * checks happen in each module's route-group layout.
 *
 * UX-007: also hands the tenant's currency and time zone to client
 * components (`useFormat()`).
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const page = await requireExistingTenant();
  const prefs = page.tenant ? await tenantFormatPrefs(page.tenant.id) : DEFAULT_FORMAT_PREFS;
  // ID-008: OpsTrack support viewing this workspace is always visible.
  const support = page.tenant ? await currentSupportBanner() : null;
  // Q5: staff the workspace two-step policy applies to are asked to set it up on every page.
  const enrol = page.tenant && !support ? await currentMfaEnrolmentPrompt() : null;
  return (
    <FormatProvider prefs={prefs}>
      {support ? <SupportSessionBanner staff={support.staff} reason={support.reason} readOnly={support.readOnly} expiresAt={support.expiresAt.toISOString()} actingAs={support.actingAs} sessionId={support.id} /> : null}
      {/* Q5 follow-up: during the grace period a banner with the deadline; after it, the blocking prompt. */}
      {enrol && !enrol.blocking ? <MfaEnrolmentBanner isOwner={enrol.isOwner} policy={enrol.policy} deadline={enrol.deadline} /> : null}
      {children}
      {/* ID-005: authenticator prompt when an action needs a fresh code (two-step sign-in on). */}
      <StepUpDialog loginPath="/admin/auth/login" />
      {enrol?.blocking ? <MfaEnrolmentPrompt isOwner={enrol.isOwner} policy={enrol.policy} /> : null}
    </FormatProvider>
  );
}
