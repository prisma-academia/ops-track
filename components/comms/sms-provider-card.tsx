"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { apiGet } from "@/lib/client/api";
import type { SmsProviderStatus } from "@/lib/comms/sms-provider-status";

const money = (amount: number, currency: string) => {
  try {
    return new Intl.NumberFormat("en-NG", { style: "currency", currency }).format(amount);
  } catch {
    return `${currency} ${amount.toFixed(2)}`;
  }
};

/** NOT-004: Termii on the console System health page: balance, sender ids, OTP route, delivery reports. */
export function SmsProviderCard() {
  const [status, setStatus] = useState<SmsProviderStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void apiGet<SmsProviderStatus>("/api/platform/sms-provider").then((res) => {
      if (res.error || !res.data) setError(res.error?.message ?? "Could not load the SMS provider.");
      else setStatus(res.data);
    });
  }, []);

  return (
    <Card className="gap-3 p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="font-semibold text-foreground">SMS provider (Termii)</h3>
          <p className="mt-1 text-sm text-muted-foreground">Balance, sender ids and routes for SMS notices and text-message codes.</p>
        </div>
        {status ? (
          <Badge variant="outline" className={status.configured ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}>
            {status.configured ? "Key set" : "Not set up"}
          </Badge>
        ) : null}
      </div>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {!status && !error ? <p className="text-sm text-muted-foreground">Checking…</p> : null}
      {status && !status.configured ? (
        <p className="text-sm text-muted-foreground">TERMII_API_KEY is blank on this server: SMS deliveries are skipped with a reason and the client only logs what it would send.</p>
      ) : null}
      {status?.configured ? (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Balance</dt>
          <dd className="font-medium tabular-nums">{status.balance ? money(status.balance.amount, status.balance.currency) : "Not available"}</dd>
          <dt className="text-muted-foreground">Sender id</dt>
          <dd className="font-medium">{status.senderId ?? "Missing (TERMII_SENDER_ID)"}</dd>
          <dt className="text-muted-foreground">Code route</dt>
          <dd className="font-medium uppercase">{status.otpChannel}</dd>
          <dt className="text-muted-foreground">Delivery reports</dt>
          <dd className="font-medium">{status.webhookConfigured ? "Signed (/api/webhooks/termii)" : "Not set up (TERMII_WEBHOOK_SECRET)"}</dd>
          <dt className="text-muted-foreground">Notices</dt>
          <dd className="font-medium">{status.sendingEnabled ? "Sending" : "Off"}</dd>
        </dl>
      ) : null}
      {status?.error ? <p className="text-sm text-destructive">{status.error}</p> : null}
      {status?.senderIds.length ? (
        <div className="space-y-1">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Sender ids on the account</p>
          <ul className="flex flex-wrap gap-2">
            {status.senderIds.map((s) => (
              <li key={s.senderId}>
                <Badge variant="outline" className={s.status.toLowerCase() === "active" ? "border-emerald-500/30 text-emerald-700 dark:text-emerald-300" : "text-muted-foreground"}>
                  {s.senderId} · {s.status}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </Card>
  );
}
