import { isFeatureEnabled } from "@/lib/ops/flags";
import { EINVOICE_PROVIDERS, StubEInvoiceTransport, serverTransports, type EInvoiceProvider, type EInvoiceTransport } from "./adapter";
import { NrsTransport, nrsConfigFromEnv } from "./nrs";
import { eInvoiceAccess } from "@/lib/platform/settings-compliance";

/**
 * Q15 (FIN-011): which e-invoice transports a workspace may use.
 *
 * - stub (test IRNs, nothing sent): always in development; on the live
 *   server only where the console switch `einvoice_test` is on (test and
 *   demo workspaces).
 * - nrs (real NRS API): only on a server with EINVOICE_TRANSPORT=nrs and
 *   the NRS keys, and only where the console switch `einvoice_nrs` is on.
 *
 * Checked when the owner turns e-invoicing on or picks a transport, and
 * again on every submission (a switch can be turned off later).
 */
export type TransportStatus = { allowed: boolean; reason: string | null };
export type EInvoiceAvailability = Record<EInvoiceProvider, TransportStatus> & { nrsConfigured: boolean };

export async function eInvoiceAvailability(tenantId: string, env: NodeJS.ProcessEnv = process.env): Promise<EInvoiceAvailability> {
  // Q15: the console Compliance page sets the platform mode (off / sandbox / production, with a
  // list of workspaces allowed on production); the einvoice_test / einvoice_nrs switches also allow it per workspace.
  const [testFlag, nrsFlag, access] = await Promise.all([
    isFeatureEnabled(tenantId, "einvoice_test").catch(() => false),
    isFeatureEnabled(tenantId, "einvoice_nrs").catch(() => false),
    eInvoiceAccess(tenantId).catch(() => "test" as const),
  ]);
  if (access === "off") {
    const reason = "E-invoicing is switched off on the platform (console, Settings, Compliance).";
    return { stub: { allowed: false, reason }, nrs: { allowed: false, reason }, nrsConfigured: false };
  }
  const testOn = testFlag || access === "test";
  const nrsOn = nrsFlag || access === "live";
  const devServer = env.NODE_ENV !== "production";
  const offered = serverTransports(env).includes("nrs");
  const { config, missing } = nrsConfigFromEnv(env);
  const stub: TransportStatus = devServer || testOn
    ? { allowed: true, reason: null }
    : { allowed: false, reason: "The test transport is for test and demo workspaces only. Ask OpsTrack support to switch on live NRS e-invoicing for this workspace." };
  let nrs: TransportStatus;
  if (!offered) nrs = { allowed: false, reason: "Live NRS e-invoicing isn't available on this server yet." };
  else if (!config) nrs = { allowed: false, reason: `Live NRS e-invoicing isn't set up on this server yet (missing ${missing.join(", ")}).` };
  else if (!nrsOn) nrs = { allowed: false, reason: "Live NRS e-invoicing isn't switched on for this workspace. Ask OpsTrack support." };
  else nrs = { allowed: true, reason: null };
  return { stub, nrs, nrsConfigured: offered && !!config };
}

export function isEInvoiceProvider(p: string): p is EInvoiceProvider {
  return (EINVOICE_PROVIDERS as readonly string[]).includes(p);
}

/** The transport for a workspace's chosen provider, or the reason it can't be used now. */
export async function transportFor(tenantId: string, provider: string, env: NodeJS.ProcessEnv = process.env): Promise<{ transport: EInvoiceTransport; error: null } | { transport: null; error: string }> {
  if (!isEInvoiceProvider(provider)) return { transport: null, error: `The e-invoice provider "${provider}" isn't available on this server.` };
  const availability = await eInvoiceAvailability(tenantId, env);
  const status = availability[provider];
  if (!status.allowed) return { transport: null, error: status.reason ?? "This e-invoice transport isn't allowed for this workspace." };
  if (provider === "stub") return { transport: new StubEInvoiceTransport(env.EINVOICE_STUB_FAIL === "1"), error: null };
  const { config } = nrsConfigFromEnv(env);
  if (!config) return { transport: null, error: "Live NRS e-invoicing isn't set up on this server yet." };
  return { transport: new NrsTransport(config), error: null };
}
