"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

type Props = {
  error: Error & { digest?: string };
  unstable_retry?: () => void;
  reset?: () => void;
  homeHref?: string;
  homeLabel?: string;
};

/**
 * UX-009: one error state for every workspace. Plain words, a retry, a way
 * home, and the reference staff need to find the server log (`digest`).
 * Server error messages are already generic in production; client messages
 * are not shown because they can carry internal details.
 */
export function RouteError({ error, unstable_retry, reset, homeHref = "/", homeLabel = "Go to dashboard" }: Props) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const retry = unstable_retry ?? reset;
  const offline = typeof navigator !== "undefined" && navigator.onLine === false;
  return (
    <div role="alert" className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-center shadow-sm">
        <h2 className="text-lg font-semibold">{offline ? "You are offline" : "This page could not load"}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {offline
            ? "Check your connection, then try again. Nothing you saved has been lost."
            : "Something went wrong on our side. Try again; if it keeps happening, contact support with the reference below."}
        </p>
        {error.digest ? (
          <p className="mt-3 font-mono text-xs text-muted-foreground">
            Reference: <span className="select-all">{error.digest}</span>
          </p>
        ) : null}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          {retry ? <Button onClick={() => retry()}>Try again</Button> : null}
          <Button variant="outline" asChild>
            <Link href={homeHref}>{homeLabel}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
