// Server components: the "Fleet Summary" and "Permitted Branches" tab panels.
import type { ReactNode } from "react";
import { Building, MapPin, Shield, type LucideIcon } from "lucide-react";

import { Card } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { AppIcon } from "@/components/ui/app-icon";

export type AccountClient = {
  companyName?: string | null;
  email: string;
  contactPerson?: string | null;
  phone?: string | null;
  approvalRequirement?: string | null;
  billingCycleDays?: number | null;
  dailyMaxLiters?: number | null;
  allowedStations: { station: { id: string; name: string; code: string; location?: string | null } }[];
};

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between py-1.5">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

function DetailCard({ icon, title, children }: { icon: LucideIcon; title: string; children: ReactNode }) {
  return (
    <Card className="p-5 sm:p-6 space-y-4 rounded-2xl border-border bg-card">
      <div className="flex items-center gap-2 border-b border-border pb-3">
        <div className="flex size-7 items-center justify-center rounded-md bg-primary/10 text-primary">
          <AppIcon icon={icon} size={16} strokeWidth={2} />
        </div>
        <h3 className="text-sm font-bold text-foreground">{title}</h3>
      </div>
      <div className="space-y-2.5 text-xs divide-y divide-border/30">{children}</div>
    </Card>
  );
}

export function OverviewPanel({ client, tenantName }: { client: AccountClient; tenantName: string }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
      <DetailCard icon={Building} title="Corporate Account Details">
        <DetailRow label="Registered Company">
          <span className="font-semibold text-foreground">{client.companyName || "—"}</span>
        </DetailRow>
        <DetailRow label="Corporate Email">
          <span className="font-mono font-medium text-foreground">{client.email}</span>
        </DetailRow>
        <DetailRow label="Fleet Operations Officer">
          <span className="font-medium text-foreground">{client.contactPerson || "—"}</span>
        </DetailRow>
        <DetailRow label="Contact Phone">
          <span className="font-mono text-foreground">{client.phone || "—"}</span>
        </DetailRow>
        <DetailRow label="Authorization Mode">
          <span className="font-medium text-foreground">
            {client.approvalRequirement === "MANAGER_ONLY" ? "Station Manager Verification" : "Client Admin Real-Time Approval"}
          </span>
        </DetailRow>
      </DetailCard>

      <DetailCard icon={Shield} title="Fleet Fueling Policy">
        <DetailRow label="Payment Processor">
          <span className="font-medium text-foreground">Paid to the station; recorded by staff</span>
        </DetailRow>
        <DetailRow label="Billing Cycle">
          <span className="font-mono text-foreground">Every {client.billingCycleDays || 30} Days</span>
        </DetailRow>
        <DetailRow label="Interest / Penalty Fee">
          <span className="font-medium text-primary font-mono">0% (None)</span>
        </DetailRow>
        <DetailRow label="Daily Max Volume Limit">
          <span className="font-mono font-bold text-foreground">
            {client.dailyMaxLiters ? `${client.dailyMaxLiters} Liters / Day` : "Unlimited"}
          </span>
        </DetailRow>
        <DetailRow label="Network Provider">
          <span className="font-semibold text-foreground">{tenantName} Operations</span>
        </DetailRow>
      </DetailCard>
    </div>
  );
}

export function StationsPanel({ client, tenantName }: { client: AccountClient; tenantName: string }) {
  const stations = client.allowedStations;
  return (
    <Card className="p-5 sm:p-6 space-y-4 rounded-2xl border-border bg-card">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h3 className="text-sm font-bold text-foreground">Authorized Station Branches</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Your drivers can only collect fuel at these approved branches within the {tenantName} network.
          </p>
        </div>
        <span className="text-xs font-mono text-muted-foreground bg-muted/60 px-2.5 py-1 rounded-md border border-border/40">
          {stations.length} Branches Enabled
        </span>
      </div>

      {stations.length === 0 ? (
        <div className="text-center py-12 text-xs text-muted-foreground space-y-2">
          <AppIcon icon={MapPin} size={28} strokeWidth={2} className="mx-auto text-muted-foreground/40" />
          <p>No specific station branches configured. Contact station operations to assign branch access.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
          {stations.map(({ station: st }) => (
            <div
              key={st.id}
              className="p-4 rounded-xl border border-border bg-card shadow-2xs hover:border-border/80 transition-colors flex justify-between items-start"
            >
              <div className="space-y-1">
                <div className="font-bold text-sm text-foreground">{st.name}</div>
                <div className="text-xs text-muted-foreground font-mono bg-muted/60 inline-block px-1.5 py-0.5 rounded">{st.code}</div>
                {st.location && (
                  <div className="flex items-center gap-1 text-xs text-muted-foreground pt-1">
                    <AppIcon icon={MapPin} size={13} strokeWidth={2} className="shrink-0" />
                    <span className="truncate">{st.location}</span>
                  </div>
                )}
              </div>
              <Badge variant="outline" className="text-xs text-primary border-primary/30 bg-primary/10">
                Approved
              </Badge>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
