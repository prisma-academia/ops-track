import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

/**
 * Ops alerts to the on-call channel (`15` §14). ntfy over plain HTTP, set by
 * env vars only (NTFY_URL + NTFY_TOPIC, optional NTFY_TOKEN). Never throws:
 * a failed alert is logged, and the caller's own failure still shows in the
 * console. Alerts must not carry PII or secrets.
 */
export type OpsAlert = {
  title: string;
  message: string;
  /** P1 pages (ntfy "urgent"), P2 goes to chat ("high"), P3 is a digest item ("default"). */
  priority: "P1" | "P2" | "P3";
  tags?: string[];
};

const NTFY_PRIORITY = { P1: "urgent", P2: "high", P3: "default" } as const;

export function opsAlertsConfigured(): boolean {
  return Boolean(env.NTFY_URL && env.NTFY_TOPIC);
}

export async function sendOpsAlert(alert: OpsAlert, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  if (!opsAlertsConfigured()) {
    logger.warn({ alert: alert.title, priority: alert.priority }, "ops_alert_not_configured");
    return false;
  }
  const url = `${env.NTFY_URL!.replace(/\/$/, "")}/${encodeURIComponent(env.NTFY_TOPIC!)}`;
  const headers: Record<string, string> = {
    // ntfy reads the title from a header; keep it to plain ASCII.
    Title: alert.title.replace(/[^\x20-\x7e]/g, "").slice(0, 200),
    Priority: NTFY_PRIORITY[alert.priority],
    Tags: ["opstrack", alert.priority.toLowerCase(), ...(alert.tags ?? [])].join(","),
  };
  if (env.NTFY_TOKEN) headers.Authorization = `Bearer ${env.NTFY_TOKEN}`;
  try {
    const res = await fetchImpl(url, { method: "POST", headers, body: alert.message.slice(0, 4000), signal: AbortSignal.timeout(10_000) });
    if (!res.ok) {
      logger.error({ status: res.status, alert: alert.title }, "ops_alert_failed");
      return false;
    }
    return true;
  } catch (err) {
    logger.error({ err, alert: alert.title }, "ops_alert_failed");
    return false;
  }
}
