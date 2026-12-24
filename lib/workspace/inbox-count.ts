import { useSyncExternalStore } from "react";

/**
 * UX-003: the inbox unread count, shared on the page. The header bell owns
 * the one live stream (NOT-006) and publishes each count here; the phone tab
 * bar reads it, so the Inbox tab carries the same badge without a second
 * EventSource. Client only (a module-level value per browser tab).
 */
let current = 0;
const listeners = new Set<() => void>();

/** Publish the latest unread count (the header calls this on every change). */
export function publishInboxCount(count: number): void {
  const next = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (next === current) return;
  current = next;
  for (const l of listeners) l();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The latest unread count (0 on the server and until the header has one). */
export function useInboxCount(): number {
  return useSyncExternalStore(subscribe, () => current, () => 0);
}

/** "9+" style label for a small badge. */
export function badgeLabel(count: number): string {
  return count > 9 ? "9+" : String(count);
}
