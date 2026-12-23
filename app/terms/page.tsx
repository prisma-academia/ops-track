import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/landing/legal-document-page";
import { loadPublicLegalPage } from "@/lib/platform/legal-public";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Terms of service", description: "The OpsTrack terms of service in force." };

/** PLAT-004: terms of service (version in force, published in the console). */
export default async function TermsPage() {
  return <LegalDocumentPage d={await loadPublicLegalPage("terms")} />;
}
