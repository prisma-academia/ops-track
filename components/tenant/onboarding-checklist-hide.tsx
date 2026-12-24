"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** Lets an owner hide the checklist on this device; it can be brought back. */
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

export function ChecklistHide({ storageKey, children }: { storageKey: string; children: ReactNode }) {
  const hidden = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(storageKey) === "1",
    () => false,
  );
  const set = (v: boolean) => {
    if (v) window.localStorage.setItem(storageKey, "1");
    else window.localStorage.removeItem(storageKey);
    listeners.forEach((l) => l());
  };
  if (hidden) {
    return (
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={() => set(false)}>Show setup checklist</Button>
      </div>
    );
  }
  return (
    <div className="relative">
      {children}
      <Button variant="ghost" size="sm" className="absolute top-4 right-4" onClick={() => set(true)}>Hide</Button>
    </div>
  );
}
