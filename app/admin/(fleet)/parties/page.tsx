import { redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/shell";
import { duplicateSuggestions, listParties } from "@/lib/parties/service";
import { PARTY_READ_ANY_OF } from "@/lib/parties/access";
import { PartiesScreen } from "./parties-screen";
import { NewPartyButton } from "./party-forms";

export const metadata = { title: "Counterparties" };

/**
 * DM-004: one list of the businesses and people the tenant deals with,
 * built from customers, clients, organizations, suppliers and transporters,
 * with the dedupe assistant beside it. The legacy screens stay as they are.
 */
export default async function PartiesPage() {
  const actor = await requireTenantPage();
  if (!PARTY_READ_ANY_OF.some((k) => hasPermission(actor, k))) redirect("/admin/fleet/unauthorized");
  const take = 25;
  const [{ total, items }, suggestions] = await Promise.all([listParties(actor.tenantId, { take, skip: 0 }), duplicateSuggestions(actor.tenantId)]);
  return (
    <div>
      <PageHeader title="Counterparties" action={actor.isOwner ? <NewPartyButton /> : null} />
      <PartiesScreen
        initialItems={JSON.parse(JSON.stringify(items))}
        initialTotal={total}
        pageSize={take}
        suggestions={JSON.parse(JSON.stringify(suggestions))}
        canManage={actor.isOwner}
      />
    </div>
  );
}
