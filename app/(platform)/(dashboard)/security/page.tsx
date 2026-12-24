import { prisma } from "@/lib/db/client";
import { requirePlatformPage } from "@/lib/auth/page-guards";
import { PageHeader } from "@/components/shell";
import { getConsoleSecurity, mfaRequiredFor } from "@/lib/platform/console-settings";
import { SecurityPanel } from "./panel";

/** ID-005: the signed-in staff member's own two-step sign-in. */
export default async function SecurityPage() {
  const actor = await requirePlatformPage(undefined, { allowMfaEnrolment: true });
  const [user, policy] = await Promise.all([
    prisma.platformUser.findUniqueOrThrow({
      where: { id: actor.userId },
      select: { mfaEnabledAt: true, mfaRecoveryHashes: true },
    }),
    getConsoleSecurity(),
  ]);
  // CON-001: staff the policy applies to land here until they set it up.
  const required = mfaRequiredFor(policy.mfaPolicy, actor);
  return (
    <div className="flex max-w-2xl flex-col gap-6">
      <PageHeader title="My security" />
      {required && !user.mfaEnabledAt ? (
        <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="font-medium">Two-step sign-in is required for your account.</p>
          <p className="mt-1">Set it up below to use the rest of the console.</p>
        </div>
      ) : null}
      <SecurityPanel enabledAt={user.mfaEnabledAt?.toISOString() ?? null} recoveryLeft={user.mfaRecoveryHashes.length} />
    </div>
  );
}
