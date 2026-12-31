"use client";

import type { ReactNode } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { HugeiconsIcon } from "@hugeicons/react";
import { Building02Icon, Calculator01Icon, ViewIcon } from "@hugeicons/core-free-icons";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function SettingsPageTabs({
  header,
  general,
  fleet,
  visibility,
  showFleetTab = false,
}: {
  header: ReactNode;
  general: ReactNode;
  fleet: ReactNode;
  visibility: ReactNode;
  showFleetTab?: boolean;
}) {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  // showFleetTab marks the owner, who gets both owner-only tabs.
  const requested = searchParams.get("tab");
  const tab =
    showFleetTab && (requested === "fleet" || requested === "visibility")
      ? requested
      : "general";

  const onTabChange = (value: string) => {
    if (value !== "general" && !showFleetTab) return;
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
              <HugeiconsIcon icon={Building02Icon} size={16} />
              General
            </TabsTrigger>
            {showFleetTab ? (
              <TabsTrigger
                value="fleet"
                className="h-11 gap-2 rounded-none px-4 text-sm font-medium"
              >
                <HugeiconsIcon icon={Calculator01Icon} size={16} />
                Fleet accounting
              </TabsTrigger>
            ) : null}
            {showFleetTab ? (
              <TabsTrigger
                value="visibility"
                className="h-11 gap-2 rounded-none px-4 text-sm font-medium"
              >
                <HugeiconsIcon icon={ViewIcon} size={16} />
                Page visibility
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
      {showFleetTab ? (
        <TabsContent value="visibility" className="mt-6 focus-visible:outline-none">
          {visibility}
        </TabsContent>
      ) : null}
    </Tabs>
  );
}
