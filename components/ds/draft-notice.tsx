"use client";

import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Draft } from "./use-draft";

/** UX-002: "You have an unsaved draft" with Restore and Discard, for forms using useDraft. */
export function DraftNotice<T>({ draft, onRestore, what = "this form" }: { draft: Draft<T>; onRestore: (value: T) => void; what?: string }) {
  if (!draft.saved) return null;
  const { value, savedAt } = draft.saved;
  const when = new Date(savedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  return (
    <div role="status" className="flex flex-col gap-2 rounded-lg border bg-muted/40 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
      <p className="flex items-center gap-2">
        <History className="size-4 text-muted-foreground" aria-hidden="true" />
        You have an unsaved draft of {what} from {when}.
      </p>
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          onClick={() => {
            onRestore(value);
            draft.clear();
          }}
        >
          Restore draft
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={draft.clear}>
          Discard
        </Button>
      </div>
    </div>
  );
}
