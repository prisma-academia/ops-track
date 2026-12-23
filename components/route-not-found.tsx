import Link from "next/link";
import { Button } from "@/components/ui/button";

type Props = {
  /** What could not be found, in plain words ("This trip", "This page"). */
  thing?: string;
  homeHref?: string;
  homeLabel?: string;
};

/**
 * UX-009: the "not found" state inside a module shell (`11` §6), so a missing
 * trip, station or invoice keeps the sidebar and header instead of dropping
 * to the bare root page. Shown when a page calls `notFound()`.
 */
export function RouteNotFound({ thing = "This page", homeHref = "/", homeLabel = "Go to dashboard" }: Props) {
  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-center shadow-sm">
        <h2 className="text-lg font-semibold">Not found</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {thing} does not exist, was removed, or you do not have access to it. Check the link, or go back and pick it from the list.
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button variant="outline" asChild>
            <Link href={homeHref}>{homeLabel}</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
