"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { apiPost } from "@/lib/client/api";

type Stamp = string | null;
type Props = {
  transportId: string;
  status: "IN_TRANSIT" | "COMPLETED" | "CANCELLED" | "LOSS";
  createdAt: string;
  loadedAt: Stamp;
  departedAt: Stamp;
  arrivedAt: Stamp;
  completedAt: Stamp;
  cancelledAt: Stamp;
};

const fmt = (s: Stamp) =>
  s ? new Date(s).toLocaleString("en-NG", { timeZone: "Africa/Lagos", dateStyle: "medium", timeStyle: "short" }) : null;

/** FLT-002: the trip's timeline; while in transit, record loaded / departed / arrived. */
export function TripMilestones(p: Props) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const open = p.status === "IN_TRANSIT";

  const record = async (milestone: "LOADED" | "DEPARTED" | "ARRIVED") => {
    setBusy(milestone);
    const res = await apiPost(`/api/tenant/fleet/transports/${p.transportId}/milestones`, { milestone });
    setBusy(null);
    if (res.error) {
      toast.error(res.error.message);
      return;
    }
    toast.success("Recorded.");
    router.refresh();
  };

  const steps: { key: string; label: string; at: Stamp; milestone?: "LOADED" | "DEPARTED" | "ARRIVED" }[] = [
    { key: "created", label: "Dispatched", at: p.createdAt },
    { key: "loaded", label: "Loaded", at: p.loadedAt, milestone: "LOADED" },
    { key: "departed", label: "Departed", at: p.departedAt, milestone: "DEPARTED" },
    { key: "arrived", label: "Arrived", at: p.arrivedAt, milestone: "ARRIVED" },
    p.status === "CANCELLED"
      ? { key: "cancelled", label: "Cancelled", at: p.cancelledAt }
      : { key: "completed", label: p.status === "LOSS" ? "Closed as loss" : "Completed", at: p.completedAt },
  ];

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Trip timeline</CardTitle>
      </CardHeader>
      <CardContent>
        <ol className="grid gap-3 sm:grid-cols-5">
          {steps.map((s) => (
            <li key={s.key} className="flex flex-col gap-1 border-l-2 pl-3 text-sm" style={{ borderColor: s.at ? "var(--primary)" : "var(--border)" }}>
              <span className="font-medium">{s.label}</span>
              {s.at ? (
                <span className="text-muted-foreground">{fmt(s.at)}</span>
              ) : open && s.milestone ? (
                <Button size="sm" variant="outline" className="w-fit" disabled={busy !== null} onClick={() => record(s.milestone!)}>
                  {busy === s.milestone ? "Saving…" : `Mark ${s.label.toLowerCase()} now`}
                </Button>
              ) : (
                <span className="text-muted-foreground">Not recorded</span>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
