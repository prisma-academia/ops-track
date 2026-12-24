import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell";
import { LogoutButton } from "@/components/logout-button";
import { clientCan, type ClientActor } from "@/lib/auth/permissions";
import { PortalNav, type PortalSection } from "./portal-nav";

const ROLE_LABEL: Record<ClientActor["role"], string> = { OWNER: "Account owner", ADMIN: "Admin", FINANCE: "Finance", VIEWER: "Viewer" };

/**
 * COM-004: the client portal v2 shell. Overview · Fills · Statement · Invoices
 * (postpaid) · Payments · Analytics · Users, each its own URL.
 */
export function PortalShell({ actor, title, postpaid, children }: { actor: ClientActor; title: string; postpaid: boolean; children: ReactNode }) {
  const sections: PortalSection[] = [
    { href: "/dashboard", label: "Overview" },
    // COM-004: the old dashboard "Fuel Dispenses" tab, as its own paged section.
    { href: "/fills", label: "Fills" },
    { href: "/statement", label: "Statement" },
    ...(postpaid ? [{ href: "/invoices", label: "Invoices" }] : []),
    { href: "/payments", label: "Payments" },
    { href: "/analytics", label: "Analytics" },
    ...(clientCan(actor, "users") ? [{ href: "/users", label: "Users" }] : []),
    // ID-003: where this login is signed in (every role, for its own sign-ins).
    { href: "/security", label: "Security" },
  ];
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={title}
        action={
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-muted-foreground sm:inline">{ROLE_LABEL[actor.role]}</span>
            <LogoutButton endpoint="/api/auth/logout" postLogoutPath="/auth/login" logoutContext="client" />
          </div>
        }
      />
      <PortalNav sections={sections} />
      {children}
    </div>
  );
}
