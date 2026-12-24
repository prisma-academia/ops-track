import type { ReactNode } from "react";
import { PageHeader } from "@/components/shell";
import { LogoutButton } from "@/components/logout-button";
import { TRANSPORTER_ROLE_LABEL, transporterCan, type TransporterActor } from "@/lib/auth/transporter-actor";
import { PartnerNav, type PartnerSection } from "./partner-nav";

/** FLT-012: Overview · Offers · Trips · Trucks & drivers · Settlements · Statement · People · Sign-ins. */
export function PartnerShell({ actor, title, children }: { actor: TransporterActor; title: string; children: ReactNode }) {
  const sections: PartnerSection[] = [
    { href: "/partner", label: "Overview" },
    { href: "/partner/offers", label: "Trip offers" },
    { href: "/partner/trips", label: "Trips" },
    { href: "/partner/fleet", label: "Trucks & drivers" },
    { href: "/partner/settlements", label: "Settlements" },
    { href: "/partner/statement", label: "Statement" },
    ...(transporterCan(actor, "users") ? [{ href: "/partner/users", label: "People" }] : []),
    { href: "/partner/account", label: "Sign-ins" },
  ];
  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 p-4 sm:p-6 lg:p-8">
      <PageHeader
        title={title}
        action={
          <div className="flex items-center gap-3">
            <span className="hidden text-xs text-muted-foreground sm:inline">{TRANSPORTER_ROLE_LABEL[actor.role]}</span>
            <LogoutButton endpoint="/api/partner/logout" postLogoutPath="/partner/login" />
          </div>
        }
      />
      <PartnerNav sections={sections} />
      {children}
    </div>
  );
}
