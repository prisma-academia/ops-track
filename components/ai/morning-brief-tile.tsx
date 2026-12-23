import { MorningBriefCard } from "@/components/ai/morning-brief-card"
import { canReadBrief, latestBrief } from "@/lib/ai/tenant-api"
import type { TenantActor } from "@/lib/auth/permissions"

/**
 * UX-009: the morning brief as its own streamed tile (wrap it in Suspense),
 * so a dashboard no longer waits for the brief before showing anything.
 * Renders under the page guard's bound tenant context.
 */
export async function MorningBriefTile({ actor }: { actor: TenantActor }) {
  const brief = canReadBrief(actor) ? await latestBrief(actor.tenantId) : null
  return <MorningBriefCard initial={brief} canRebuild={actor.isOwner} />
}
