"use client";

import { Button } from "@/components/ui/button";

/** Browser print is the PDF for now (no PDF library). */
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <Button type="button" variant="outline" size="sm" className="print:hidden" onClick={() => window.print()}>
      {label}
    </Button>
  );
}
