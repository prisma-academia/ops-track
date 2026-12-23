"use client";

import { Button } from "@/components/ui/button";

/** STN-011: print the compliance pack (save as PDF from the print dialog) or download the litre-test log. */
export function PackActions({ csvHref }: { csvHref: string }) {
  return (
    <div className="flex flex-wrap gap-2 print:hidden">
      <Button size="sm" onClick={() => window.print()}>Print / save as PDF</Button>
      <Button size="sm" variant="outline" asChild>
        <a href={csvHref}>Download litre tests (CSV)</a>
      </Button>
    </div>
  );
}
