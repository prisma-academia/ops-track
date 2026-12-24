"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { Server as CloudServerIcon, Database as Database01Icon, HardDrive as HardDriveIcon, Mail as Mail01Icon, RefreshCw as RefreshIcon, MessageCircle as WhatsAppIcon, MessageSquareText as SmsIcon, CreditCard as PaymentsIcon } from "lucide-react";
import { AppIcon, type AppIconType } from "@/components/ui/app-icon";
import { SmsProviderCard } from "@/components/comms/sms-provider-card";

type HealthStatus = {
  database: boolean;
  s3: boolean;
  smtp: boolean;
  redis: boolean;
  /** CON-011: null = not set up on this server (not counted as a failure). */
  whatsapp?: boolean | null;
  yusr?: boolean | null;
  sms?: boolean | null;
  capabilities?: { databaseBackup?: boolean };
};

const CHECKS: {
  key: keyof Pick<HealthStatus, "database" | "s3" | "smtp" | "redis" | "whatsapp" | "yusr" | "sms">;
  title: string;
  description: string;
  icon: AppIconType;
}[] = [
  {
    key: "database",
    title: "Database",
    description: "PostgreSQL connection used by tenants, fleet, and stations.",
    icon: Database01Icon,
  },
  {
    key: "s3",
    title: "Object storage",
    description: "MinIO / S3 bucket used for logos, receipts, and documents.",
    icon: HardDriveIcon,
  },
  {
    key: "smtp",
    title: "Email",
    description: "Outbound SMTP used for invites, trials, and alerts.",
    icon: Mail01Icon,
  },
  {
    key: "redis",
    title: "Cache",
    description: "Upstash Redis used for rate limiting and short-lived cache.",
    icon: CloudServerIcon,
  },
  {
    key: "whatsapp",
    title: "WhatsApp",
    description: "WhatsApp gateway used for broadcasts (the instance must be connected to its phone).",
    icon: WhatsAppIcon,
  },
  {
    key: "sms",
    title: "SMS",
    description: "SMS provider used for notification texts (checked with the account balance call; no message is sent).",
    icon: SmsIcon,
  },
  {
    key: "yusr",
    title: "Payments (Yusr)",
    description: "Yusr API used when workspaces pay their OpsTrack invoices or top up credit.",
    icon: PaymentsIcon,
  },
];

/** A check that is not set up here (null) is left out of the count. */
const counted = (s: HealthStatus) => CHECKS.filter((c) => s[c.key] !== null && s[c.key] !== undefined);

async function loadHealth(): Promise<{ data: HealthStatus } | { error: string }> {
  try {
    const res = await fetch("/api/platform/health");
    if (!res.ok) throw new Error("Failed to fetch health status");
    return { data: (await res.json()) as HealthStatus };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to fetch health status" };
  }
}

export default function HealthPage() {
  const [status, setStatus] = useState<HealthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [checkedAt, setCheckedAt] = useState<Date | null>(null);

  const apply = (r: { data: HealthStatus } | { error: string }) => {
    if ("data" in r) {
      setStatus(r.data);
      setCheckedAt(new Date());
    } else {
      setError(r.error);
    }
    setLoading(false);
  };

  const fetchHealth = async () => {
    setLoading(true);
    setError(null);
    apply(await loadHealth());
  };

  useEffect(() => {
    // First check on mount (state is set in the callback, after the request).
    void loadHealth().then(apply);
  }, []);

  const healthyCount = status
    ? counted(status).filter((check) => status[check.key]).length
    : 0;
  const totalCount = status ? counted(status).length : CHECKS.length;
  const allHealthy = !!status && healthyCount === totalCount;

  return (
    <div className="space-y-6">
      <PageHeader
        title="System Health"
        action={
          <Button type="button" variant="outline" onClick={fetchHealth} disabled={loading}>
            <AppIcon
              icon={RefreshIcon}
              size={16}
              className={cn(loading && "animate-spin")}
            />
            Refresh
          </Button>
        }
      />

      {error ? (
        <Card className="border-destructive/30 bg-destructive/10 p-6">
          <p className="font-medium text-destructive">Could not load health data</p>
          <p className="mt-1 text-sm text-destructive/80">{error}</p>
        </Card>
      ) : (
        <>
          <Card className="flex flex-col gap-3 p-5 py-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span
                className={cn(
                  "size-2.5 rounded-full",
                  loading ? "bg-muted-foreground/40" : allHealthy ? "bg-emerald-500" : "bg-destructive"
                )}
              />
              <div>
                <p className="font-medium text-foreground">
                  {loading
                    ? "Checking services…"
                    : allHealthy
                      ? "All services are responding"
                      : `${healthyCount} of ${totalCount} services are responding`}
                </p>
                <p className="text-sm text-muted-foreground">
                  {checkedAt
                    ? `Last checked ${checkedAt.toLocaleTimeString()}`
                    : "Waiting for the first check"}
                </p>
              </div>
            </div>
            {!loading && status ? (
              <Badge
                variant="outline"
                className={cn(
                  "w-fit font-medium",
                  allHealthy
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-destructive/30 bg-destructive/10 text-destructive"
                )}
              >
                {allHealthy ? "Operational" : "Needs attention"}
              </Badge>
            ) : null}
          </Card>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {CHECKS.map((check) => {
              const healthy = !!status?.[check.key];
              const notSetUp = !!status && (status[check.key] === null || status[check.key] === undefined);
              return (
                <Card key={check.key} className="gap-0 overflow-hidden p-0 py-0">
                  <div
                    className={cn(
                      "h-1",
                      loading || notSetUp ? "bg-muted" : healthy ? "bg-emerald-500" : "bg-destructive"
                    )}
                  />
                  <div className="flex flex-col gap-4 p-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex size-10 items-center justify-center rounded-xl bg-muted text-foreground">
                        <AppIcon icon={check.icon} size={20} />
                      </div>
                      {loading ? (
                        <Badge variant="outline" className="text-muted-foreground">
                          Checking
                        </Badge>
                      ) : notSetUp ? (
                        <Badge variant="outline" className="text-muted-foreground">
                          Not set up
                        </Badge>
                      ) : (
                        <Badge
                          variant="outline"
                          className={cn(
                            "font-medium",
                            healthy
                              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                              : "border-destructive/30 bg-destructive/10 text-destructive"
                          )}
                        >
                          {healthy ? "Operational" : "Unavailable"}
                        </Badge>
                      )}
                    </div>
                    <div>
                      <h3 className="font-semibold text-foreground">{check.title}</h3>
                      <p className="mt-1 text-sm text-muted-foreground">{check.description}</p>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
          <SmsProviderCard />
        </>
      )}
    </div>
  );
}
