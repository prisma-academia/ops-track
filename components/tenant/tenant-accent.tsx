import { accentCss, accentTokens } from "@/lib/ui/contrast";
import { DEFAULT_PRIMARY_COLOR } from "@/lib/tenant/settings";

/**
 * UX-001: the tenant's own colour as the accent token in its workspace
 * (`bg-tenant-accent text-tenant-accent-foreground`, `text-tenant-accent-text`).
 * The foreground is picked for contrast; the untouched default leaves the
 * OpsTrack brand in place. Server component, rendered once per tenant layout.
 */
export function TenantAccentStyle({ colour }: { colour: string | null | undefined }) {
  const tokens = accentTokens(colour, DEFAULT_PRIMARY_COLOR);
  if (!tokens) return null;
  return <style>{accentCss(tokens)}</style>;
}
