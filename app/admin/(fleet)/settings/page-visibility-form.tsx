"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { apiPatch } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { TogglePage } from "@/lib/navigation/page-visibility";

function PagesCard({
  title,
  pages,
  hidden,
  onChange,
}: {
  title: string;
  pages: TogglePage[];
  hidden: string[];
  onChange: (hidden: string[]) => void;
}) {
  const visibleCount = pages.filter((p) => !hidden.includes(p.href)).length;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">{title}</CardTitle>
        <CardDescription>
          {visibleCount} of {pages.length} pages visible
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {pages.map((page) => (
          <label key={page.href} className="flex items-center justify-between gap-3 py-2.5">
            <span className="text-sm font-medium">
              {page.title}
              {page.group ? (
                <span className="block text-xs font-normal text-muted-foreground">{page.group}</span>
              ) : null}
            </span>
            <Switch
              checked={!hidden.includes(page.href)}
              onCheckedChange={(on) =>
                onChange(on ? hidden.filter((h) => h !== page.href) : [...hidden, page.href])
              }
              aria-label={`Show ${page.title}`}
            />
          </label>
        ))}
      </CardContent>
    </Card>
  );
}

export function PageVisibilityForm({
  fleetPages,
  stationPages,
  initialHiddenFleet,
  initialHiddenStation,
}: {
  fleetPages: TogglePage[];
  stationPages: TogglePage[];
  initialHiddenFleet: string[];
  initialHiddenStation: string[];
}) {
  const router = useRouter();
  const [hiddenFleet, setHiddenFleet] = useState(initialHiddenFleet);
  const [hiddenStation, setHiddenStation] = useState(initialHiddenStation);
  const [pending, setPending] = useState(false);

  const onSave = async () => {
    setPending(true);
    const res = await apiPatch("/api/tenant/settings", {
      settings: { hiddenFleetPages: hiddenFleet, hiddenStationPages: hiddenStation },
    });
    setPending(false);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    toast.success("Page visibility saved.");
    router.refresh();
  };

  return (
    <div className="space-y-4 pb-10">
      <p className="text-sm text-muted-foreground">
        Switched-off pages are removed from the menu and search for everyone in this workspace.
        Overview and Settings are always visible.
      </p>
      <div className="grid gap-6 lg:grid-cols-2 lg:items-start">
        <PagesCard title="Fleet pages" pages={fleetPages} hidden={hiddenFleet} onChange={setHiddenFleet} />
        <PagesCard title="Station pages" pages={stationPages} hidden={hiddenStation} onChange={setHiddenStation} />
      </div>
      <div className="flex justify-end">
        <Button onClick={onSave} disabled={pending}>
          {pending ? "Saving…" : "Save visibility"}
        </Button>
      </div>
    </div>
  );
}
