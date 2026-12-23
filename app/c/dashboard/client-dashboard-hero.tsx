// Server components: breadcrumb, account banner and the four metric cards.
// Vehicle and driver counts are FleetCount islands so they follow adds and removals.
import type { ReactNode } from "react";
import { ArrowUpRight, Car, Fuel, House, ReceiptText, Users, Wallet, type LucideIcon } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { AppIcon } from "@/components/ui/app-icon";
import { grouped, nairaAmount, nairaWhole } from "./client-dashboard-model";
import { FleetCount } from "./fleet-context";

export type HeroClient = {
  companyName?: string | null;
  email: string;
  billingModel: string;
  creditLimit: number;
};

function HeaderStat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <span className="text-xs text-muted-foreground uppercase tracking-wider font-semibold">{label}</span>
      <span className="font-mono text-sm sm:text-base font-bold text-foreground">{children}</span>
    </div>
  );
}

export function ClientDashboardBanner({
  client,
  tenantName,
  balance,
  totalVolume,
}: {
  client: HeroClient;
  tenantName: string;
  balance: number;
  totalVolume: number;
}) {
  const prepaid = client.billingModel === "PREPAID";
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground font-medium">
        <AppIcon icon={House} size={14} strokeWidth={2} className="size-3.5" />
        <span>/</span>
        <span>Client Portal</span>
        <span>/</span>
        <span className="text-foreground">Fleet Operations</span>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5 sm:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div className="flex items-start gap-4">
          <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-primary/10 border border-primary/20 text-primary shadow-2xs">
            <AppIcon icon={Fuel} size={24} strokeWidth={2} className="size-6" />
          </div>
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-foreground">{client.companyName || client.email}</h1>
              <Badge
                variant={prepaid ? "default" : "secondary"}
                className={
                  prepaid
                    ? "bg-primary/15 text-primary border-primary/30 text-xs font-mono font-semibold"
                    : "bg-muted text-foreground border-border text-xs font-mono font-semibold"
                }
              >
                {client.billingModel} ACCOUNT
              </Badge>
            </div>
            <p className="text-xs text-muted-foreground">
              Corporate Fleet Fueling, Real-time Consumption & Wallet Management — Network:{" "}
              <span className="font-semibold text-foreground">{tenantName}</span>
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 lg:pt-0 border-t lg:border-t-0 border-border/60">
          <HeaderStat label={prepaid ? "Deposit" : "Debt"}>{nairaWhole(balance)}</HeaderStat>
          <HeaderStat label="Fleet">
            <FleetCount kind="vehicles" /> Vehicles
          </HeaderStat>
          <HeaderStat label="Drivers">
            <FleetCount kind="drivers" /> Active
          </HeaderStat>
          <HeaderStat label="Volume">{grouped(totalVolume)} L</HeaderStat>
        </div>
      </div>
    </div>
  );
}

function MetricCard({
  icon,
  iconClass,
  pill,
  value,
  caption,
  footer,
}: {
  icon: LucideIcon;
  iconClass: string;
  pill: ReactNode;
  value: ReactNode;
  caption: string;
  footer: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-card p-4 sm:p-5 shadow-xs flex flex-col justify-between space-y-3">
      <div className="flex items-center justify-between">
        <div className={`flex size-9 items-center justify-center rounded-lg bg-sidebar-accent/80 ${iconClass} border border-border/70`}>
          <AppIcon icon={icon} size={18} strokeWidth={2} />
        </div>
        {pill}
      </div>
      <div>
        <div className="text-xl sm:text-2xl font-bold font-mono text-foreground">{value}</div>
        <div className="text-xs text-muted-foreground font-medium mt-0.5">{caption}</div>
      </div>
      <div className="pt-2 border-t border-border/40">
        <span className="inline-flex items-center text-xs font-medium text-muted-foreground bg-muted/60 px-2 py-0.5 rounded-md">{footer}</span>
      </div>
    </div>
  );
}

const PRIMARY_PILL = "text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20";

export function ClientMetricCards({
  client,
  balance,
  orderCount,
  totalVolume,
}: {
  client: HeroClient;
  balance: number;
  orderCount: number;
  totalVolume: number;
}) {
  const prepaid = client.billingModel === "PREPAID";
  return (
    <div className="lg:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
      <MetricCard
        icon={Wallet}
        iconClass="text-primary"
        pill={<span className={PRIMARY_PILL}>{client.billingModel}</span>}
        value={nairaAmount(balance)}
        caption={prepaid ? "Available Deposit Balance" : "Outstanding Fuel Debt"}
        footer={prepaid ? "Updated when the station records a payment" : `Credit Limit: ₦${grouped(Number(client.creditLimit))}`}
      />
      <MetricCard
        icon={ReceiptText}
        iconClass="text-foreground"
        pill={
          <div className="flex items-center gap-1 text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-500 border border-emerald-500/20">
            <span>+18%</span>
            <AppIcon icon={ArrowUpRight} size={11} strokeWidth={2} />
          </div>
        }
        value={orderCount}
        caption="Total Fuel Collections"
        footer={`${grouped(totalVolume)} Liters Dispensed`}
      />
      <MetricCard
        icon={Car}
        iconClass="text-foreground"
        pill={
          <span className="text-xs font-mono font-medium px-2 py-0.5 rounded-full bg-muted text-muted-foreground border border-border/60">
            All Active
          </span>
        }
        value={<FleetCount kind="vehicles" />}
        caption="Registered Fleet Vehicles"
        footer="Assigned Branch Access"
      />
      <MetricCard
        icon={Users}
        iconClass="text-foreground"
        pill={<span className={PRIMARY_PILL}>Verified</span>}
        value={<FleetCount kind="drivers" />}
        caption="Authorized Fleet Drivers"
        footer="SMS Token Ready"
      />
    </div>
  );
}
