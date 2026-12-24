import { redirect } from "next/navigation";

export default function FleetAccountingSettingsRedirect() {
  redirect("/admin/workspace/settings?tab=fleet");
}
