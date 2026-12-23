"use client";

import { unstable_catchError, type ErrorInfo } from "next/error";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorState } from "./state-panels";

/**
 * UX-009: an error boundary for one dashboard tile (or any streamed panel),
 * so a failing tile shows its own small error with a retry instead of taking
 * the whole page to the module's error.tsx. Wrap it around the tile's
 * <Suspense>. "Try again" re-fetches the tile's Server Components
 * (unstable_retry); redirect() and notFound() still pass through.
 *
 *   <TileBoundary title="Fleet figures">
 *     <Suspense fallback={<KpiTilesSkeleton />}><KpiTiles q={q} /></Suspense>
 *   </TileBoundary>
 */
function TileFallback({ title, className }: { title: string; className?: string }, { error, unstable_retry }: ErrorInfo) {
  const digest = (error as Error & { digest?: string }).digest ?? null;
  return (
    <ErrorState
      className={className ?? "p-6"}
      title={`${title} could not load`}
      description="The rest of the page is fine. Try again, and if it keeps failing, quote the reference to support."
      reference={digest}
      action={
        <Button type="button" variant="outline" size="sm" onClick={() => unstable_retry()}>
          <RotateCw className="size-4" aria-hidden="true" />
          Try again
        </Button>
      }
    />
  );
}

export const TileBoundary = unstable_catchError(TileFallback);
