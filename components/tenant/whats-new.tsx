"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Sparkles } from "lucide-react";
import { apiGet } from "@/lib/client/api";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

/** CON-008: the "What's new" feed. "Seen" is remembered on this device. */
type Entry = { id: string; title: string; body: string; linkUrl: string | null; linkLabel: string | null; startsAt: string };
const SEEN_KEY = "opstrack:whats-new-seen";

export function WhatsNew() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    let live = true;
    void apiGet<Entry[]>("/api/tenant/announcements?placement=changelog").then((res) => {
      if (!live || res.error || !res.data) return;
      const seen = window.localStorage.getItem(SEEN_KEY) ?? "";
      setEntries(res.data);
      setUnread(res.data.filter((e) => e.startsAt > seen).length);
    });
    return () => {
      live = false;
    };
  }, []);

  if (!entries.length) return null;
  const markSeen = (open: boolean) => {
    if (!open) return;
    window.localStorage.setItem(SEEN_KEY, entries[0].startsAt);
    setUnread(0);
  };

  return (
    <Sheet onOpenChange={markSeen}>
      <SheetTrigger asChild>
        <Button variant="outline" size="icon-lg" className="relative size-10 shrink-0 rounded-full border border-border bg-transparent text-foreground shadow-none hover:bg-transparent dark:bg-transparent dark:hover:bg-transparent" aria-label={unread ? `What's new, ${unread} unread` : "What's new"}>
          <Sparkles className="h-5 w-5" aria-hidden />
          {unread ? <span className="absolute right-1.5 top-1.5 size-2.5 rounded-full bg-primary" aria-hidden /> : null}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>What&apos;s new</SheetTitle>
          <SheetDescription>Recent improvements to OpsTrack.</SheetDescription>
        </SheetHeader>
        <ol className="flex flex-col gap-5 px-4 pb-6">
          {entries.map((e) => (
            <li key={e.id} className="border-l-2 border-border pl-3">
              <p className="text-xs text-muted-foreground">{new Date(e.startsAt).toLocaleDateString("en-NG", { day: "numeric", month: "short", year: "numeric" })}</p>
              <p className="font-medium">{e.title}</p>
              <p className="whitespace-pre-line text-sm text-muted-foreground">{e.body}</p>
              {e.linkUrl ? (
                <Link href={e.linkUrl} className="text-sm font-medium underline-offset-2 hover:underline" {...(e.linkUrl.startsWith("https://") ? { target: "_blank", rel: "noreferrer" } : {})}>
                  {e.linkLabel || "Take a look"}
                </Link>
              ) : null}
            </li>
          ))}
        </ol>
      </SheetContent>
    </Sheet>
  );
}
