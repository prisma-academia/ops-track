import type { ReactNode } from "react";
import { LegalAcceptanceGate } from "@/components/tenant/legal-acceptance-gate";

/** Q28: after the 30-day grace the owner accepts new legal versions before this opens. */
export default function Layout({ children }: { children: ReactNode }) {
  return <LegalAcceptanceGate area="fleet settings">{children}</LegalAcceptanceGate>;
}
