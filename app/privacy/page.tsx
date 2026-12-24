import type { Metadata } from "next";
import { LegalDocumentPage } from "@/components/landing/legal-document-page";
import { loadPublicLegalPage } from "@/lib/platform/legal-public";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Privacy notice", description: "The OpsTrack privacy notice in force." };

/** PLAT-004: privacy notice (version in force, published in the console). */
export default async function PrivacyPage() {
  return <LegalDocumentPage d={await loadPublicLegalPage("privacy")} />;
}
