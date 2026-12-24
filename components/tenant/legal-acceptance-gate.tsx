import type { ReactNode } from "react";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { legalAcceptanceBlocks } from "@/lib/legal/acceptance";
import { LegalAcceptanceRequired } from "./legal-acceptance-required";

/**
 * Q28 (owner decision 2026-12-24): wraps the billing and settings sections.
 * Once a terms, privacy or DPA version has been in force for 30 days without
 * the owner accepting it, the owner sees the acceptance screen here instead
 * of the page. Other staff and view-only support sessions pass through (they
 * cannot accept for the workspace).
 */
export async function LegalAcceptanceGate({ area, children }: { area: string; children: ReactNode }) {
  const actor = await requireTenantPage();
  const status = await legalAcceptanceBlocks(actor);
  if (!status) return <>{children}</>;
  return <LegalAcceptanceRequired status={status} area={area} />;
}
