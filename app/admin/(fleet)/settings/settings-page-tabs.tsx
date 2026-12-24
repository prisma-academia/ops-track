"use client";

import type { ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Building2 as Building02Icon, Calculator as Calculator01Icon, ScrollText as PolicyIcon, ShieldCheck as ComplianceIcon } from "lucide-react";
import { AppIcon } from "@/components/ui/app-icon";

export function SettingsPageTabs({
  header,
  general,
  fleet,
  policies,
  compliance,
  showFleetTab = false,
}: {
  header: ReactNode;
  general: ReactNode;
  fleet: ReactNode;
  /** TEN-003: owner-only operating policies tab. */
  policies?: ReactNode;
  /** Owner-only compliance settings (VAT on write-offs, litre tests, second-person amounts, offline allowances). */
  compliance?: ReactNode;
  showFleetTab?: boolean;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requested = searchParams.get("tab");
  const tab =
    showFleetTab && requested === "fleet" ? "fleet" : policies && requested === "policies" ? "policies" : compliance && requested === "compliance" ? "compliance" : "general";

  const onTabChange = (value: string) => {
    if (value === "fleet" && !showFleetTab) return;
    if (value === "policies" && !policies) return;
    if (value === "compliance" && !compliance) return;
    const params = new URLSearchParams(searchParams.toString());
    if (value === "general") {
      params.delete("tab");
    } else {
      params.set("tab", value);
    }
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };

  return (
    <Tabs value={tab} onValueChange={onTabChange} className="w-full gap-0">
      <section className="overflow-hidden rounded-xl border bg-background shadow-sm">
        {header}
        <div className="flex justify-end border-t px-3 sm:px-6">
          <TabsList variant="line" className="h-11 w-auto justify-end gap-0 bg-transparent p-0">
            <TabsTrigger
              value="general"
              className="h-11 gap-2 rounded-none px-4 text-sm font-medium"
            >
              <AppIcon icon={Building02Icon} size={16} />
              General
            </TabsTrigger>
            {showFleetTab ? (
              <TabsTrigger
                value="fleet"
                className="h-11 gap-2 rounded-none px-4 text-sm font-medium"
              >
                <AppIcon icon={Calculator01Icon} size={16} />
                Fleet accounting
              </TabsTrigger>
            ) : null}
            {policies ? (
              <TabsTrigger value="policies" className="h-11 gap-2 rounded-none px-4 text-sm font-medium">
                <AppIcon icon={PolicyIcon} size={16} />
                Policies
              </TabsTrigger>
            ) : null}
            {compliance ? (
              <TabsTrigger value="compliance" className="h-11 gap-2 rounded-none px-4 text-sm font-medium">
                <AppIcon icon={ComplianceIcon} size={16} />
                Compliance
              </TabsTrigger>
            ) : null}
          </TabsList>
        </div>
      </section>
      <TabsContent value="general" className="mt-6 focus-visible:outline-none">
        {general}
      </TabsContent>
      {showFleetTab ? (
        <TabsContent value="fleet" className="mt-6 focus-visible:outline-none">
          {fleet}
        </TabsContent>
      ) : null}
      {policies ? (
        <TabsContent value="policies" className="mt-6 focus-visible:outline-none">
          {policies}
        </TabsContent>
      ) : null}
      {compliance ? (
        <TabsContent value="compliance" className="mt-6 focus-visible:outline-none">
          {compliance}
        </TabsContent>
      ) : null}
    </Tabs>
  );
}
