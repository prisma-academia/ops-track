import { requireTenantPage } from "@/lib/auth/page-guards";
import { PageHeader } from "@/components/shell";
import { HelpDesk } from "./help-desk";

export const metadata = { title: "Help & support" };

/** CON-009: ask OpsTrack support for help and follow the conversation. */
export default async function HelpPage() {
  const actor = await requireTenantPage();
  return (
    <div className="space-y-6">
      <div>
        <PageHeader title="Help & support" />
        <p className="-mt-4 text-sm text-muted-foreground">
          Ask the OpsTrack team. You get the answer here and by e-mail.{actor.isOwner ? " As the owner you see every request from your workspace." : " You see the requests you sent."}
        </p>
      </div>
      <HelpDesk />
    </div>
  );
}
