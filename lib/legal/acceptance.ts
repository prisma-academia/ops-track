import { z } from "zod";
import { prisma } from "@/lib/db/client";
import { getContext } from "@/lib/db/tenant-context";
import { DomainError } from "@/lib/api/domain-error";
import { audit } from "@/lib/auth/audit";
import type { TenantActor } from "@/lib/auth/permissions";
import { getLegalDocuments } from "@/lib/platform/console-settings";
import { getComplianceSettings } from "@/lib/platform/settings-compliance";
import { acceptanceRequiredFrom, type LegalStatus, type LegalStatusItem } from "./acceptance-shared";
import { LEGAL_DOC_LABELS, LEGAL_DOCS, type LegalDoc, type LegalDocuments, type LegalVersion } from "@/lib/platform/console-settings-shared";

/**
 * CON-014 (todov1/22 §2.2 Settings): acceptance tracking for the versioned
 * terms, privacy notice and DPA. The console publishes versions; the
 * workspace owner accepts each version in force for the workspace. Each
 * acceptance is kept (who, when, from where) and is never edited.
 */

export const AcceptLegalInput = z.strictObject({
  document: z.enum(LEGAL_DOCS),
  version: z.string().trim().min(1).max(20),
});

const today = (now: Date) => now.toISOString().slice(0, 10);

/** The version in force today: the newest published one whose date has come. */
export function versionInForce(list: readonly LegalVersion[], now = new Date()): LegalVersion | null {
  const t = today(now);
  return [...list].filter((v) => v.effectiveFrom <= t).sort((a, b) => (a.effectiveFrom === b.effectiveFrom ? b.publishedAt.localeCompare(a.publishedAt) : b.effectiveFrom.localeCompare(a.effectiveFrom)))[0] ?? null;
}

/** The next version already published for a later date, if any. */
export function upcomingVersion(list: readonly LegalVersion[], now = new Date()): LegalVersion | null {
  const t = today(now);
  return [...list].filter((v) => v.effectiveFrom > t).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0] ?? null;
}

export type { LegalStatus, LegalStatusItem };

/** What this workspace has accepted of the versions in force (and any already published for later). */
export async function legalStatus(actor: TenantActor, now = new Date(), docs?: LegalDocuments): Promise<LegalStatus> {
  const all = docs ?? (await getLegalDocuments());
  // Q28: the grace period is a console setting (Settings → Compliance, 30 days by default).
  const graceDays = (await getComplianceSettings()).legalGraceDays;
  const wanted = LEGAL_DOCS.flatMap((d) => {
    const cur = versionInForce(all[d], now);
    const next = upcomingVersion(all[d], now);
    return [cur ? { d, v: cur, upcoming: false } : null, next ? { d, v: next, upcoming: true } : null].filter((x): x is { d: LegalDoc; v: LegalVersion; upcoming: boolean } => !!x);
  });
  if (!wanted.length) return { canAccept: actor.isOwner, pending: 0, items: [], requiredFrom: null, blocking: false };
  const rows = await prisma.legalAcceptance.findMany({
    where: { tenantId: actor.tenantId, OR: wanted.map((w) => ({ document: w.d, version: w.v.version })) },
    select: { document: true, version: true, acceptedAt: true },
  });
  const got = new Map(rows.map((r) => [`${r.document}:${r.version}`, r.acceptedAt]));
  const t = today(now);
  const items: LegalStatusItem[] = wanted.map(({ d, v, upcoming }) => {
    const at = got.get(`${d}:${v.version}`) ?? null;
    const requiredFrom = acceptanceRequiredFrom(v.effectiveFrom, graceDays);
    return { document: d, label: LEGAL_DOC_LABELS[d], version: v.version, effectiveFrom: v.effectiveFrom, url: v.url ?? null, note: v.note ?? null, accepted: !!at, acceptedAt: at?.toISOString() ?? null, upcoming, requiredFrom, overdue: !at && !upcoming && requiredFrom <= t };
  });
  const pending = items.filter((i) => !i.accepted && !i.upcoming);
  return {
    canAccept: actor.isOwner,
    pending: pending.length,
    items,
    requiredFrom: pending.map((i) => i.requiredFrom).sort()[0] ?? null,
    blocking: pending.some((i) => i.overdue),
  };
}

/**
 * Q28: whether this owner must accept before billing or settings open.
 * Only owners are held back (only they can accept); other staff and view-only
 * support sessions pass. Fails open if the documents can't be read, so a
 * settings outage never locks an owner out of billing.
 */
export async function legalAcceptanceBlocks(actor: TenantActor, now = new Date()): Promise<LegalStatus | null> {
  // A view-only support session is not the owner and cannot accept.
  if (!actor.isOwner || getContext()?.impersonation) return null;
  try {
    const status = await legalStatus(actor, now);
    return status.blocking ? status : null;
  } catch {
    return null;
  }
}

/**
 * Q28 follow-up: the API side of the gate (lib/auth/guards.ts calls it for
 * changes under LEGAL_GATED_API_PREFIXES). Throws 403 legal_acceptance_required
 * for an owner past the grace period; same fail-open rule as the pages.
 */
export async function assertLegalAcceptedForApi(actor: TenantActor, now = new Date()) {
  const status = await legalAcceptanceBlocks(actor, now);
  if (!status) return;
  const due = status.items.filter((i) => i.overdue).map((i) => i.label.toLowerCase());
  throw new DomainError(403, "legal_acceptance_required", `Accept the updated ${due.join(", ") || "legal documents"} (use Accept in the legal banner at the top of the page) before changing billing or settings.`);
}

/** The owner accepts a published version for the workspace (accepting twice returns the first acceptance). */
export async function acceptLegal(actor: TenantActor, input: z.infer<typeof AcceptLegalInput>, meta: { ip: string | null; userAgent: string | null }, now = new Date()) {
  if (!actor.isOwner) throw new DomainError(403, "forbidden", "Only the business owner can accept legal documents for the workspace.");
  const docs = await getLegalDocuments();
  const v = docs[input.document].find((x) => x.version === input.version);
  const cur = versionInForce(docs[input.document], now);
  const next = upcomingVersion(docs[input.document], now);
  if (!v || (v.version !== cur?.version && v.version !== next?.version)) {
    throw new DomainError(409, "legal_version_not_current", `Version ${input.version} of the ${LEGAL_DOC_LABELS[input.document].toLowerCase()} is not the one in force. Refresh and accept the current version.`);
  }
  const where = { tenantId_document_version: { tenantId: actor.tenantId, document: input.document, version: input.version } };
  const existing = await prisma.legalAcceptance.findUnique({ where });
  if (existing) return { acceptance: existing, created: false };
  try {
    const acceptance = await prisma.legalAcceptance.create({
      data: { tenantId: actor.tenantId, document: input.document, version: input.version, acceptedById: actor.userId, acceptedAt: now, ip: meta.ip, userAgent: meta.userAgent?.slice(0, 300) ?? null },
    });
    await audit({
      actorType: "TENANT_USER",
      actorId: actor.userId,
      action: "legal.accept",
      tenantId: actor.tenantId,
      targetType: "LegalAcceptance",
      targetId: acceptance.id,
      after: { document: input.document, version: input.version },
      ip: meta.ip,
      userAgent: meta.userAgent,
    });
    return { acceptance, created: true };
  } catch (err) {
    if ((err as { code?: string }).code !== "P2002") throw err;
    return { acceptance: await prisma.legalAcceptance.findUniqueOrThrow({ where }), created: false };
  }
}

export type LegalAcceptanceCounts = { activeWorkspaces: number; byVersion: Record<string, number> };

/** Console (platform context): how many workspaces accepted each version, keyed `document:version`. */
export async function legalAcceptanceCounts(): Promise<LegalAcceptanceCounts> {
  const [groups, activeWorkspaces] = await Promise.all([
    prisma.legalAcceptance.groupBy({ by: ["document", "version"], _count: { _all: true } }),
    prisma.tenant.count({ where: { status: "ACTIVE" } }),
  ]);
  return { activeWorkspaces, byVersion: Object.fromEntries(groups.map((g) => [`${g.document}:${g.version}`, g._count._all])) };
}
