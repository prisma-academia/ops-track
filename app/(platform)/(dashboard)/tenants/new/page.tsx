import { PageHeader } from "@/components/shell";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { CreateTenantForm, type TenantPrefill } from "../create-form";

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v.slice(0, 200) : undefined);

export default async function NewTenantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requirePlatformPage(PERMISSIONS.PLATFORM_TENANTS_WRITE.key);
  // CON-010: "Convert to Tenant" on a lead pre-fills the form and links the lead.
  const sp = await searchParams;
  const prefill: TenantPrefill = {
    demoRequestId: one(sp.demoRequestId),
    companyName: one(sp.companyName),
    companyPhone: one(sp.companyPhone),
    ownerEmail: one(sp.ownerEmail),
    ownerFirstName: one(sp.ownerFirstName),
    ownerLastName: one(sp.ownerLastName),
  };
  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <PageHeader
        title="Register New Tenant"
        backHref="/tenants"
      />
      <CreateTenantForm prefill={prefill} />
    </div>
  );
}
