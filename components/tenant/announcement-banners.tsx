"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CircleAlert, Info, TriangleAlert, X } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";

/** CON-005: platform announcements for the signed-in user. */
type Item = { id: string; title: string; body: string; tone: "INFO" | "WARNING" | "CRITICAL"; linkUrl: string | null; linkLabel: string | null; dismissible: boolean };

const STYLE: Record<Item["tone"], { box: string; Icon: typeof Info; label: string }> = {
  INFO: { box: "border-border bg-muted/50", Icon: Info, label: "Notice" },
  WARNING: { box: "border-amber-500/40 bg-amber-500/10", Icon: TriangleAlert, label: "Warning" },
  CRITICAL: { box: "border-red-500/40 bg-red-500/10", Icon: CircleAlert, label: "Important" },
};

export function AnnouncementBanners() {
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    let live = true;
    void apiGet<Item[]>("/api/tenant/announcements").then((res) => {
      if (live && !res.error && res.data) setItems(res.data);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!items.length) return null;
  const dismiss = (id: string) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    void apiPost(`/api/tenant/announcements/${id}/dismiss`, {});
  };

  return (
    <div className="mb-4 flex flex-col gap-2">
      {items.map((a) => {
        const s = STYLE[a.tone];
        return (
          <div key={a.id} role={a.tone === "CRITICAL" ? "alert" : "status"} className={`flex items-start gap-3 rounded-md border p-3 text-sm ${s.box}`}>
            <s.Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                <span className="sr-only">{s.label}: </span>
                {a.title}
              </p>
              <p className="text-muted-foreground">{a.body}</p>
              {a.linkUrl ? (
                <Link href={a.linkUrl} className="mt-1 inline-block font-medium underline-offset-2 hover:underline" {...(a.linkUrl.startsWith("https://") ? { target: "_blank", rel: "noreferrer" } : {})}>
                  {a.linkLabel || "Learn more"}
                </Link>
              ) : null}
            </div>
            {a.dismissible ? (
              <button type="button" onClick={() => dismiss(a.id)} className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`Dismiss: ${a.title}`}>
                <X className="size-4" aria-hidden />
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
