"use client";

import * as React from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { apiPost } from "@/lib/client/api";
import { Button } from "@/components/ui/button";

type State = { kind: "working" } | { kind: "failed"; message: string };

/** Redeem the #code fragment; navigates away on success, else returns the failure state. */
async function exchange(): Promise<State | null> {
  const code = new URLSearchParams(window.location.hash.slice(1)).get("code");
  // Drop the code from the address bar and history before anything else.
  window.history.replaceState(null, "", window.location.pathname);
  if (!code) return { kind: "failed", message: "This sign-in link is incomplete. Sign in with your password." };
  const res = await apiPost<{ redirect: string }>("/api/auth/handoff", { code });
  if (res.data?.redirect) {
    window.location.replace(res.data.redirect);
    return null;
  }
  return { kind: "failed", message: res.error?.message ?? "We couldn't sign you in. Sign in with your password." };
}

export function HandoffExchange() {
  const [state, setState] = React.useState<State>({ kind: "working" });
  const started = React.useRef(false);

  React.useEffect(() => {
    if (started.current) return; // React dev double-invokes effects; the code is single-use.
    started.current = true;
    void exchange().then((next) => {
      if (next) setState(next);
    });
  }, []);

  if (state.kind === "working") {
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" aria-hidden />
        Opening your workspace…
      </p>
    );
  }
  return (
    <div role="alert" className="max-w-sm space-y-4 text-center">
      <p className="text-sm text-foreground">{state.message}</p>
      <Button asChild>
        <Link href="/admin/auth/login">Go to sign in</Link>
      </Button>
    </div>
  );
}
