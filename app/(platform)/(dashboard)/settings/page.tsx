import Link from "next/link";
import { headers } from "next/headers";
import { CheckCircle2, CircleDashed } from "lucide-react";
import { PageHeader, Card } from "@/components/shell";
import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { hasPermission, PERMISSIONS } from "@/lib/auth/permissions";
import { ABSOLUTE_TTL_MS, IDLE_LIMIT_MS } from "@/lib/auth/session-token";
import { ASSIGNABLE_STAFF_ROLES, STAFF_ROLE_INFO, staffRoleLabel } from "@/lib/auth/staff-roles";
import { clientIpFrom } from "@/lib/net/client-ip";
import { allowlistActive, getConsoleSecurity, getLegalDocuments, integrationStatus, LEGAL_DOC_LABELS, LEGAL_DOCS, mfaRequiredFor } from "@/lib/platform/console-settings";
import { legalAcceptanceCounts, versionInForce } from "@/lib/legal/acceptance";
import { acceptanceRequiredFrom } from "@/lib/legal/acceptance-shared";
import { getComplianceSettings } from "@/lib/platform/settings-compliance";
import { currentPlatformSessionId, listStaffSessions } from "@/lib/platform/staff-sessions";
import { SecurityForm, LegalVersionForm, StaffSessionsTable } from "./forms";

/** CON-014: console settings. Integration rows say only whether a value is set, never the value. */
export default async function PlatformSettingsPage() {
  const actor = await requirePlatformPage(PERMISSIONS.PLATFORM_SETTINGS_WRITE.key);
  const [security, legal, staff, acceptances, sessions, compliance] = await Promise.all([
    getConsoleSecurity(0),
    getLegalDocuments(),
    prisma.platformUser.findMany({
      orderBy: [{ isSuperAdmin: "desc" }, { createdAt: "asc" }],
      take: 200,
      select: { id: true, email: true, firstName: true, lastName: true, status: true, isSuperAdmin: true, staffRole: true, mfaEnabledAt: true },
    }),
    legalAcceptanceCounts(),
    currentPlatformSessionId().then((current) => listStaffSessions(current)),
    getComplianceSettings(0),
  ]);
  const accepted = (d: string, v: string) => acceptances.byVersion[`${d}:${v}`] ?? 0;
  const ip = clientIpFrom(await headers());
  const integrations = integrationStatus();
  const breakGlass = security.ipAllowlist.length > 0 && !allowlistActive(security);
  const active = staff.filter((s) => s.status === "ACTIVE");
  const missingMfa = active.filter((s) => !s.mfaEnabledAt && mfaRequiredFor(security.mfaPolicy, s)).length;

  return (
    <div className="space-y-6">
      <PageHeader title="Platform settings" />

      <Card className="p-6 space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">Compliance</h2>
          <Link href="/settings/compliance" className="text-sm text-primary underline-offset-4 hover:underline">Open compliance settings</Link>
        </div>
        <p className="text-sm text-muted-foreground">Record and audit log retention, permanent deletion, data request erasure, legal document grace period, link lifetime, NRS e-invoicing mode and the bank match threshold.</p>
      </Card>

      <Card className="p-6 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold">Staff and roles</h2>
          <Link href="/users" className="text-sm text-primary underline-offset-4 hover:underline">Manage staff</Link>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr><th className="py-2 pr-4 font-medium">Name</th><th className="py-2 pr-4 font-medium">Role</th><th className="py-2 pr-4 font-medium">Two-step sign-in</th><th className="py-2 font-medium">Status</th></tr>
            </thead>
            <tbody>
              {staff.map((s) => (
                <tr key={s.id} className="border-t border-border">
                  <td className="py-2 pr-4">
                    <Link href={`/users/${s.id}`} className="hover:underline">{`${s.firstName ?? ""} ${s.lastName ?? ""}`.trim() || s.email}</Link>
                    <div className="text-xs text-muted-foreground">{s.email}</div>
                  </td>
                  <td className="py-2 pr-4">{staffRoleLabel(s.staffRole, s.isSuperAdmin)}</td>
                  <td className="py-2 pr-4">{s.mfaEnabledAt ? "On" : mfaRequiredFor(security.mfaPolicy, s) ? "Off (required: must set up)" : "Off"}</td>
                  <td className="py-2">{s.status === "ACTIVE" ? "Active" : "Deactivated"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">What each role can do</summary>
          <dl className="mt-3 grid gap-2 sm:grid-cols-2">
            {ASSIGNABLE_STAFF_ROLES.map((r) => (
              <div key={r} className="rounded-md border border-border p-3">
                <dt className="font-medium">{STAFF_ROLE_INFO[r].label}</dt>
                <dd className="text-muted-foreground">{STAFF_ROLE_INFO[r].description}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-muted-foreground">Applying a role copies its permissions to the person at that moment. Changing permissions by hand afterwards makes the role Custom.</p>
        </details>
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Console security</h2>
        <ul className="text-sm text-muted-foreground list-disc pl-5 space-y-1">
          <li>Signed-in sessions end after {Math.round((IDLE_LIMIT_MS.PLATFORM ?? 0) / 60_000)} minutes without activity and after {Math.round(ABSOLUTE_TTL_MS.PLATFORM / 3_600_000)} hours at most.</li>
          <li>Sensitive staff actions ask for a fresh two-step code every 10 minutes for staff who use it.</li>
          {missingMfa > 0 ? <li className="text-amber-800">{missingMfa} active staff {missingMfa === 1 ? "member has" : "members have"} not set up two-step sign-in yet; they can only open My security until they do.</li> : null}
        </ul>
        {breakGlass ? (
          <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
            The IP allowlist is saved but switched off on the server (CONSOLE_IP_ALLOWLIST_OFF). Remove that setting once access is restored.
          </p>
        ) : null}
        <SecurityForm initial={security} canEdit={actor.isSuperAdmin} currentIp={ip} />
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Staff sessions</h2>
        <p className="text-sm text-muted-foreground">Console sessions that are still signed in. Signing one out ends it at once; the person has to sign in again.</p>
        <StaffSessionsTable sessions={sessions} canRevoke={hasPermission(actor, PERMISSIONS.PLATFORM_USERS_WRITE.key)} />
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Legal documents</h2>
        <div className="grid gap-4 md:grid-cols-3">
          {LEGAL_DOCS.map((d) => {
            const [current, ...older] = legal[d];
            const inForce = versionInForce(legal[d]);
            return (
              <div key={d} className="rounded-md border border-border p-3 text-sm">
                <h3 className="font-medium">{LEGAL_DOC_LABELS[d]}</h3>
                {current ? (
                  <>
                    <p className="mt-1">Version <span className="font-medium">{current.version}</span>, in effect from {current.effectiveFrom}</p>
                    <p className="text-xs text-muted-foreground">Owners must accept it from {acceptanceRequiredFrom(current.effectiveFrom, compliance.legalGraceDays)} to open billing and settings</p>
                    {inForce && inForce.version !== current.version ? <p className="text-xs text-muted-foreground">Not in effect yet. In force now: {inForce.version}</p> : null}
                    <p className="mt-1 text-xs">
                      Accepted by <span className="font-medium">{accepted(d, current.version)}</span> of {acceptances.activeWorkspaces} active workspaces
                    </p>
                    {inForce && inForce.version !== current.version ? (
                      <p className="text-xs">
                        Version {inForce.version}: accepted by <span className="font-medium">{accepted(d, inForce.version)}</span>
                      </p>
                    ) : null}
                    {current.url ? <a href={current.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">Open document</a> : null}
                    {older.length > 0 ? <p className="mt-1 text-xs text-muted-foreground">Earlier: {older.map((v) => `${v.version} (${accepted(d, v.version)} accepted)`).join(", ")}</p> : null}
                  </>
                ) : (
                  <p className="mt-1 text-muted-foreground">No version published yet.</p>
                )}
              </div>
            );
          })}
        </div>
        <LegalVersionForm />
        <p className="text-xs text-muted-foreground">Versions are only added, never edited. Once a version is in force, each workspace owner is asked to accept it in the app, and after {compliance.legalGraceDays} days (set in Compliance settings) billing and settings open only once it is accepted; who accepted, when and from which address is kept.</p>
      </Card>

      <Card className="p-6 space-y-4">
        <h2 className="text-sm font-semibold">Integrations</h2>
        <p className="text-sm text-muted-foreground">Read from the server settings. Only whether each one is set up is shown here; keys and passwords are never displayed.</p>
        <ul className="divide-y divide-border text-sm">
          {integrations.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div>
                <div className="font-medium">{i.label}</div>
                <div className="text-xs text-muted-foreground">{i.purpose}</div>
              </div>
              {i.configured ? (
                <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="size-4" aria-hidden />Configured</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-muted-foreground"><CircleDashed className="size-4" aria-hidden />Not configured</span>
              )}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="p-6 space-y-2">
        <h2 className="text-sm font-semibold">Database backups</h2>
        <p className="text-sm text-muted-foreground">
          Backups run on the server: scheduled PostgreSQL dumps to off-site object storage,
          managed in Dokploy. Downloading a full database dump from the web console has been
          removed because it exposed every tenant&apos;s data through one browser session.
        </p>
      </Card>
    </div>
  );
}
