"use client";

import * as React from "react";
import { Bookmark, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirm } from "./confirm-dialog";

/**
 * UX-002 DataTable v2 saved views (11 §5.2): a named copy of a list's URL
 * state (search, sort, page size and the page's own filters), kept in this
 * browser. Applying a view navigates to it, so the server renders it like any
 * other link. The page number is never saved: a view opens on page 1.
 */
export type SavedView = { name: string; query: string };

const MAX_VIEWS = 20;
const storageName = (key: string) => `opstrack:views:${key}`;

/** The query string a view saves: everything but the page number, keys sorted so the same view matches. */
export function viewQuery(params: URLSearchParams): string {
  const copy = new URLSearchParams(params);
  copy.delete("page");
  copy.sort();
  return copy.toString();
}

function parseViews(raw: string): SavedView[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((v): v is SavedView => typeof v?.name === "string" && typeof v?.query === "string")
      .slice(0, MAX_VIEWS);
  } catch {
    return [];
  }
}

function writeViews(key: string, views: SavedView[]) {
  try {
    window.localStorage.setItem(storageName(key), JSON.stringify(views.slice(0, MAX_VIEWS)));
  } catch {
    // Storage full or blocked: the views simply aren't kept.
  }
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("storage", onChange);
  window.addEventListener("opstrack:views", onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener("opstrack:views", onChange);
  };
};

export function SavedViews({ storageKey, label, current, onApply }: { storageKey: string; label: string; current: string; onApply: (query: string) => void }) {
  const raw = React.useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(storageName(storageKey)) ?? "[]",
    () => "[]",
  );
  const views = React.useMemo(() => parseViews(raw), [raw]);
  const [naming, setNaming] = React.useState(false);
  const [name, setName] = React.useState("");
  const [confirm, confirmDialog] = useConfirm();
  const selectId = React.useId();
  const nameId = React.useId();
  const active = views.find((v) => v.query === current) ?? null;

  const save = (views: SavedView[]) => {
    writeViews(storageKey, views);
    window.dispatchEvent(new Event("opstrack:views"));
  };

  function saveCurrent(e: React.FormEvent) {
    e.preventDefault();
    const n = name.trim().slice(0, 60);
    if (!n) return;
    save([{ name: n, query: current }, ...views.filter((v) => v.name !== n)]);
    setName("");
    setNaming(false);
  }

  async function remove(view: SavedView) {
    const ok = await confirm({ title: `Delete the view "${view.name}"?`, description: "Only the saved view goes; no data changes.", confirmLabel: "Delete view", destructive: true });
    if (ok) save(views.filter((v) => v.name !== view.name));
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {views.length > 0 ? (
        <>
          <label htmlFor={selectId} className="sr-only">
            Saved views of {label.toLowerCase()}
          </label>
          <select
            id={selectId}
            value={active?.name ?? ""}
            onChange={(e) => {
              const v = views.find((x) => x.name === e.target.value);
              if (v) onApply(v.query);
            }}
            className="h-9 rounded-md border bg-background px-2 text-sm"
          >
            <option value="">Saved views…</option>
            {views.map((v) => (
              <option key={v.name} value={v.name}>
                {v.name}
              </option>
            ))}
          </select>
          {active ? (
            <Button type="button" variant="ghost" size="icon" aria-label={`Delete the view ${active.name}`} onClick={() => void remove(active)}>
              <Trash2 className="size-4" aria-hidden="true" />
            </Button>
          ) : null}
        </>
      ) : null}
      {naming ? (
        <form onSubmit={saveCurrent} className="flex items-center gap-1">
          <label htmlFor={nameId} className="sr-only">
            Name for this view
          </label>
          <Input id={nameId} value={name} onChange={(e) => setName(e.target.value)} placeholder="View name" maxLength={60} className="h-9 w-40" autoFocus />
          <Button type="submit" size="sm" disabled={!name.trim()}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setNaming(false)}>
            Cancel
          </Button>
        </form>
      ) : active ? null : (
        <Button type="button" variant="outline" size="sm" onClick={() => setNaming(true)}>
          <Bookmark className="size-4" aria-hidden="true" />
          Save view
        </Button>
      )}
      {confirmDialog}
    </div>
  );
}
