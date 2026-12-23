import { redirect } from "next/navigation";
import { prisma } from "@/lib/db/client";
import { requireClientPage } from "@/lib/auth/page-guards";
import { tenantFormatPrefs } from "@/lib/format/tenant";

/** COM-004: what every portal v2 page needs: the signed-in login, the account and the workspace. */
export async function loadPortalPage() {
  const actor = await requireClientPage();
  const [client, tenant, prefs] = await Promise.all([
    prisma.client.findUnique({ where: { id: actor.clientId }, select: { id: true, billingModel: true, companyName: true, depositBalance: true, outstandingDebt: true, creditLimit: true, accountStage: true } }),
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { id: true, name: true } }),
    tenantFormatPrefs(actor.tenantId),
  ]);
  if (!client || !tenant) redirect("/auth/login");
  return { actor, client, tenant, timeZone: prefs.timeZone, postpaid: client.billingModel === "POSTPAID" };
}
