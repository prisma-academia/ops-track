import { FormatProvider } from "@/components/format-provider";
import { requireExistingTenant } from "@/lib/auth/tenant-page";
import { DEFAULT_FORMAT_PREFS } from "@/lib/format";
import { tenantFormatPrefs } from "@/lib/format/tenant";
import { currentSupportBanner } from "@/lib/auth/impersonation-session";
import { SupportSessionBanner } from "@/components/tenant/support-session-banner";
import { StepUpDialog } from "@/components/auth/step-up-dialog";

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
  return (
    <FormatProvider prefs={prefs}>
      {support ? <SupportSessionBanner staff={support.staff} reason={support.reason} readOnly={support.readOnly} expiresAt={support.expiresAt.toISOString()} /> : null}
      {children}
      {/* ID-005: authenticator prompt when an action needs a fresh code (two-step sign-in on). */}
      <StepUpDialog loginPath="/admin/auth/login" />
    </FormatProvider>
  );
}
