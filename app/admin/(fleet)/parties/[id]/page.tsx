import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { requireTenantPage } from "@/lib/auth/page-guards";
import { hasPermission } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/api/domain-error";
import { PageHeader } from "@/components/shell";
import { Badge } from "@/components/ui/badge";
import { formatDateTime, formatMoney } from "@/lib/format";
import { getParty } from "@/lib/parties/service";
import { PARTY_READ_ANY_OF } from "@/lib/parties/access";
import { PartyActions, RoleToggle } from "../party-forms";

export const metadata = { title: "Counterparty" };

const SOURCE_LABEL: Record<string, string> = { Customer: "Customer record", Client: "Client account", Organization: "Organization", Supplier: "Supplier record", Transporter: "Transporter record" };

/** DM-004: a counterparty, the legacy records behind it, and its balances read from the ledger. */
export default async function PartyPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireTenantPage();
  if (!PARTY_READ_ANY_OF.some((k) => hasPermission(actor, k))) redirect("/admin/fleet/unauthorized");
  const { id } = await params;
  const data = await getParty(actor.tenantId, id).catch((e) => {
    if (e instanceof DomainError && e.status === 404) return null;
    throw e;
  });
  if (!data) notFound();
  const { party, balances } = data;
  // DM-004: changes are owner-only until tenant.parties:write exists (lib/parties/access.ts).
  const canManage = actor.isOwner;

  const facts: [string, string | null][] = [
    ["Kind", party.kind === "PERSON" ? "Person" : "Business"],
    ["Trading name", party.tradingName],
    ["TIN", party.tin],
    ["RC number", party.rcNumber],
    ["Email", party.email],
    ["Phone", party.phone],
    ["Address", [party.address, party.lga, party.state].filter(Boolean).join(", ") || null],
    ["Contact", [party.contactPerson, party.contactPhone].filter(Boolean).join(" · ") || null],
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={party.legalName}
        backHref="/admin/fleet/parties"
        action={
          canManage ? (
            <PartyActions
              partyId={party.id}
              status={party.status}
              mergedIntoName={party.mergedInto?.legalName ?? null}
              initial={{
                status: party.status,
                kind: party.kind,
                legalName: party.legalName,
                tradingName: party.tradingName ?? "",
                tin: party.tin ?? "",
                rcNumber: party.rcNumber ?? "",
                email: party.email ?? "",
                phone: party.phone ?? "",
                address: party.address ?? "",
                state: party.state ?? "",
                lga: party.lga ?? "",
                contactPerson: party.contactPerson ?? "",
                contactPhone: party.contactPhone ?? "",
              }}
            />
          ) : null
        }
      />
      {party.status === "INACTIVE" && <p className="text-sm text-muted-foreground">This counterparty is marked inactive.</p>}

      {party.status === "MERGED" && party.mergedInto && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
          Merged into <Link className="font-medium underline" href={`/admin/fleet/parties/${party.mergedInto.id}`}>{party.mergedInto.legalName}</Link>
          {party.mergedAt && <> on {formatDateTime(party.mergedAt)}</>}.
        </div>
      )}

      <section className="rounded-lg border p-4">
        <h2 className="mb-3 text-sm font-semibold">Details</h2>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {facts.map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="w-28 shrink-0 text-muted-foreground">{k}</dt>
              <dd>{v ?? "—"}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section className="rounded-lg border p-4">
        <h2 className="mb-3 text-sm font-semibold">Roles and linked records</h2>
        {party.roles.length === 0 ? (
          <p className="text-sm text-muted-foreground">No roles.</p>
        ) : (
          <ul className="divide-y text-sm">
            {party.roles.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2">
                <Badge variant="outline">{r.label}</Badge>
                {r.sourceType ? <span className="text-muted-foreground">{SOURCE_LABEL[r.sourceType] ?? r.sourceType}</span> : <span className="text-muted-foreground">Added by hand</span>}
                {!r.active && <Badge variant="secondary">Off</Badge>}
                <span className="ml-auto flex items-center gap-2">
                  {r.href && <Link className="text-primary hover:underline" href={r.href}>Open</Link>}
                  {canManage && party.status !== "MERGED" && <RoleToggle partyId={party.id} roleId={r.id} active={r.active} />}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-lg border p-4">
        <h2 className="mb-1 text-sm font-semibold">Balances</h2>
        <p className="mb-3 text-xs text-muted-foreground">From the ledger: every posted line for the records linked above. Older balances that have not been brought into the ledger are not shown here.</p>
        {balances.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing posted to the ledger for this counterparty yet.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground">
              <tr><th className="py-1 font-medium">Account</th><th className="py-1 text-right font-medium">Debit</th><th className="py-1 text-right font-medium">Credit</th><th className="py-1 text-right font-medium">Balance</th></tr>
            </thead>
            <tbody>
              {balances.map((b) => (
                <tr key={b.accountId} className="border-t">
                  <td className="py-1">{b.code} {b.name}</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(b.debit)}</td>
                  <td className="py-1 text-right tabular-nums">{formatMoney(b.credit)}</td>
                  <td className="py-1 text-right font-medium tabular-nums">{formatMoney(b.balance)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {party.mergedFrom.length > 0 && (
        <section className="rounded-lg border p-4">
          <h2 className="mb-2 text-sm font-semibold">Merged into this record</h2>
          <ul className="text-sm">
            {party.mergedFrom.map((m) => (
              <li key={m.id}><Link className="hover:underline" href={`/admin/fleet/parties/${m.id}`}>{m.legalName}</Link>{m.mergedAt && <span className="text-muted-foreground"> · {formatDateTime(m.mergedAt)}</span>}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
