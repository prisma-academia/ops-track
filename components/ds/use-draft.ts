"use client";

import * as React from "react";

/**
 * UX-002 draft autosave (11 §5.2 "Forms"): a long form keeps what was typed in
 * this browser while it is filled in, so a reload, a lost signal or a closed
 * tab does not lose it. The page offers the draft back (see <DraftNotice>);
 * nothing is restored without the user choosing to.
 *
 *   const draft = useDraft("expense.new", values);
 *   ...
 *   <DraftNotice draft={draft} onRestore={(v) => setValues(v)} />
 *   // after a successful save:
 *   draft.clear();
 *
 * Kept in localStorage under `opstrack:draft:<key>`, for `maxAgeMs` (default
 * 7 days). Never use it for secrets (passwords, PINs, card details).
 */
export type Draft<T> = {
  /** The draft found when the form opened, or null. */
  saved: { value: T; savedAt: number } | null;
  /** Forget the draft (after a successful submit, or "Discard"). */
  clear: () => void;
};

const name = (key: string) => `opstrack:draft:${key}`;
const CHANGE = "opstrack:draft";

const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export function useDraft<T>(key: string | null, value: T, opts: { delayMs?: number; maxAgeMs?: number; enabled?: boolean } = {}): Draft<T> {
  const delayMs = opts.delayMs ?? 800;
  const maxAgeMs = opts.maxAgeMs ?? 7 * 86_400_000;
  const enabled = opts.enabled ?? true;
  // Once this form has saved its own draft (the user typed), the old one is no longer offered.
  const [wrote, setWrote] = React.useState(false);
  const [dismissed, setDismissed] = React.useState(false);
  const live = React.useSyncExternalStore(
    subscribe,
    () => (key ? freshDraft(name(key), maxAgeMs) : null),
    () => null,
  );
  const first = React.useRef(true);

  React.useEffect(() => {
    if (!key || !enabled) return;
    // The first render is the form's starting values, not an edit.
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      setWrote(true);
      try {
        window.localStorage.setItem(name(key), JSON.stringify({ v: value, at: Date.now() }));
      } catch {
        // Storage full or blocked: no draft.
      }
    }, delayMs);
    return () => clearTimeout(t);
  }, [key, value, delayMs, enabled]);

  const clear = React.useCallback(() => {
    setDismissed(true);
    // A form reset right after a submit is not a new draft.
    first.current = true;
    if (!key) return;
    try {
      window.localStorage.removeItem(name(key));
    } catch {
      // ignore
    }
    window.dispatchEvent(new Event(CHANGE));
  }, [key]);

  const saved = React.useMemo(() => {
    if (dismissed || wrote || live === null) return null;
    try {
      const parsed = JSON.parse(live) as { v: T; at: number };
      if (typeof parsed?.at !== "number") return null;
      return { value: parsed.v, savedAt: parsed.at };
    } catch {
      return null;
    }
  }, [dismissed, wrote, live]);

  return { saved, clear };
}

/** The stored draft, or null when there is none or it is older than `maxAgeMs`. */
function freshDraft(key: string, maxAgeMs: number): string | null {
  const raw = safeRead(key);
  if (!raw) return null;
  try {
    const at = (JSON.parse(raw) as { at?: unknown }).at;
    return typeof at === "number" && Date.now() - at <= maxAgeMs ? raw : null;
  } catch {
    return null;
  }
}

function safeRead(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}
