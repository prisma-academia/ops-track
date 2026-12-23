"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { LIVE_UPDATE_EVENT, type LiveUpdateHint } from "@/lib/notifications/live-client";

/**
 * NOT-006 follow-up: refresh a server-rendered screen when a record of the
 * given kinds changes (a hint from the live stream). Debounced, and skipped
 * while the tab is hidden; the next visible change refreshes it.
 */
export function LiveRefresh({ kinds, delayMs = 1500 }: { kinds: ReadonlyArray<LiveUpdateHint["kind"]>; delayMs?: number }) {
  const router = useRouter();
  const key = kinds.join(",");
  useEffect(() => {
    const wanted = new Set(key.split(","));
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUpdate = (e: Event) => {
      const hint = (e as CustomEvent<LiveUpdateHint>).detail;
      if (!hint || !wanted.has(hint.kind) || document.visibilityState === "hidden" || timer) return;
      timer = setTimeout(() => {
        timer = null;
        router.refresh();
      }, delayMs);
    };
    window.addEventListener(LIVE_UPDATE_EVENT, onUpdate);
    return () => {
      window.removeEventListener(LIVE_UPDATE_EVENT, onUpdate);
      if (timer) clearTimeout(timer);
    };
  }, [key, delayMs, router]);
  return null;
}
