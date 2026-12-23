import { getLegalDocuments } from "@/lib/platform/console-settings";
import { upcomingVersion, versionInForce } from "@/lib/legal/acceptance";
import { redirect } from "next/navigation";
import { bindPlatformPageContext } from "@/lib/db/page-context";
import { LEGAL_DOC_LABELS, type LegalDoc } from "@/lib/platform/console-settings-shared";

/**
 * PLAT-004 / CON-014: what the public /terms and /privacy pages show. The
 * documents themselves are published in the console (Settings → Legal) as a
 * version, a date and a link; these pages send visitors to the version in
 * force, or say none is published yet. Call with platform context bound.
 */
export async function publicLegalDocument(doc: LegalDoc, now = new Date()) {
  const list = (await getLegalDocuments())[doc];
  const current = versionInForce(list, now);
  const next = upcomingVersion(list, now);
  return {
    label: LEGAL_DOC_LABELS[doc],
    current: current ? { version: current.version, effectiveFrom: current.effectiveFrom, url: current.url ?? null, note: current.note ?? null } : null,
    upcoming: next ? { version: next.version, effectiveFrom: next.effectiveFrom, url: next.url ?? null } : null,
  };
}

export type PublicLegalDocument = Awaited<ReturnType<typeof publicLegalDocument>>;

/**
 * For the page: bind platform context and load the document. When the version
 * in force has a link and nothing newer is announced, the visitor goes straight to it.
 */
export async function loadPublicLegalPage(doc: LegalDoc): Promise<PublicLegalDocument> {
  bindPlatformPageContext();
  const d = await publicLegalDocument(doc);
  if (d.current?.url && !d.upcoming) redirect(d.current.url);
  return d;
}
