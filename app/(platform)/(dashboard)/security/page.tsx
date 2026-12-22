import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PageHeader } from "@/components/shell";
import { SecurityPanel } from "./panel";

/** ID-005: the signed-in staff member's own two-step sign-in. */
export default async function SecurityPage() {
  const actor = await requirePlatformPage();
  const user = await prisma.platformUser.findUniqueOrThrow({
    where: { id: actor.userId },
    select: { mfaEnabledAt: true, mfaRecoveryHashes: true },
  });
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader title="My security" />
      <SecurityPanel enabledAt={user.mfaEnabledAt?.toISOString() ?? null} recoveryLeft={user.mfaRecoveryHashes.length} />
    </div>
  );
}
